from typing import Annotated, List, Optional

import pytz
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

import models
from auth import get_current_user, get_user_name_by_id
from database import get_db
from dtos import retiroDTO
from historial import _retirar_item, now
from item_categories import category_is_consumable
from obras import require_active_obra
from stock_reservation import available_quantity, reserved_unit_quantity
from unit_service import STATUS_EN_STOCK, STATUS_PREPARADA, find_unit_by_code

router = APIRouter(prefix="/preparados", tags=["preparados"])
db_dependency = Annotated[Session, Depends(get_db)]
TIMEZONE = pytz.timezone("America/Argentina/Buenos_Aires")


class PreparedLineDTO(BaseModel):
    itemId: int
    quantity: int = Field(1, ge=1)
    code: Optional[str] = None
    unitId: Optional[int] = None
    label: Optional[str] = None


class PreparedCreateDTO(BaseModel):
    place: str
    name: Optional[str] = None
    pickup_person: Optional[str] = None
    note: Optional[str] = None
    lines: List[PreparedLineDTO]


class PreparedUpdateDTO(BaseModel):
    pickup_person: Optional[str] = None
    note: Optional[str] = None
    place: Optional[str] = None
    name: Optional[str] = None
    lines: Optional[List[PreparedLineDTO]] = None


class PreparedRetirarDTO(BaseModel):
    pickup_person: Optional[str] = None
    note: Optional[str] = None
    occurredAt: Optional[str] = None


def _serialize_line(line: models.PreparedTripLine) -> dict:
    return {
        "id": line.id,
        "item_id": line.item_id,
        "quantity": int(line.quantity or 0),
        "unit_id": line.unit_id,
        "code": line.code or "",
        "label": line.label or (line.item.name if line.item else ""),
        "item_name": line.item.name if line.item else "",
    }


def _serialize_trip(trip: models.PreparedTrip) -> dict:
    return {
        "id": trip.id,
        "place": trip.place,
        "name": trip.name or "",
        "prepared_by": trip.prepared_by,
        "pickup_person": trip.pickup_person or "",
        "note": trip.note or "",
        "status": trip.status,
        "created_at": trip.created_at.isoformat() if trip.created_at else None,
        "taken_at": trip.taken_at.isoformat() if trip.taken_at else None,
        "cancelled_at": trip.cancelled_at.isoformat() if trip.cancelled_at else None,
        "viaje_id": trip.viaje_id,
        "lines": [_serialize_line(line) for line in (trip.lines or [])],
        "lines_count": len(trip.lines or []),
        "units_count": sum(int(line.quantity or 0) for line in (trip.lines or [])),
    }


def _release_trip_units(db: Session, trip: models.PreparedTrip):
    for line in trip.lines or []:
        if not line.unit_id:
            continue
        unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == line.unit_id).first()
        if unit and unit.status == STATUS_PREPARADA:
            unit.status = STATUS_EN_STOCK


def _apply_lines(db: Session, trip: models.PreparedTrip, rows: List[PreparedLineDTO], exclude_trip_id: Optional[int] = None):
    reserved_units = []
    try:
        for row in rows:
            item = db.query(models.Item).filter(models.Item.id == row.itemId, models.Item.status == 1).first()
            if not item:
                raise HTTPException(status_code=404, detail="No está ese producto")
            amount = int(row.quantity or 0)
            if amount < 1:
                raise HTTPException(status_code=400, detail="La cantidad tiene que ser mayor a 0")

            unit = None
            code = (row.code or "").strip() or None
            if row.unitId:
                unit = (
                    db.query(models.ItemUnit)
                    .filter(models.ItemUnit.id == row.unitId, models.ItemUnit.item_id == item.id)
                    .first()
                )
            elif code:
                unit = find_unit_by_code(db, code)
                if unit and unit.item_id != item.id:
                    raise HTTPException(status_code=400, detail=f"El código {code} no es de {item.name}")

            if item.inner_quantity and not unit:
                raise HTTPException(status_code=400, detail=f"Elegí el código de {item.name}")

            if unit:
                if item.track_units and unit.status != STATUS_EN_STOCK:
                    raise HTTPException(status_code=400, detail=f"{unit.code} no está en depósito")
                if item.inner_quantity:
                    inside = max(1, int(unit.quantity or 1))
                    already = reserved_unit_quantity(db, unit.id, exclude_trip_id)
                    room = max(0, inside - already)
                    if amount > room:
                        raise HTTPException(
                            status_code=400,
                            detail=f"En {unit.code} quedan {room} (hay {inside} adentro)",
                        )
                    line_qty = amount
                    if amount >= inside:
                        unit.status = STATUS_PREPARADA
                        reserved_units.append(unit)
                else:
                    if item.track_units:
                        unit.status = STATUS_PREPARADA
                        reserved_units.append(unit)
                    line_qty = 1
                label = (row.label or "").strip() or unit.name or unit.code or item.name
                code = unit.code
                unit_id = unit.id
            else:
                available = available_quantity(db, item, exclude_trip_id)
                if amount > available:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"Solo hay {available} disponibles por cantidad de {item.name} "
                            "(el resto puede estar en códigos o ya preparado)"
                        ),
                    )
                line_qty = amount
                label = (row.label or item.name or "").strip() or item.name
                unit_id = None
                code = None

            db.add(
                models.PreparedTripLine(
                    trip_id=trip.id,
                    item_id=item.id,
                    quantity=line_qty,
                    unit_id=unit_id,
                    code=code,
                    label=label,
                )
            )
        return reserved_units
    except Exception:
        for unit in reserved_units:
            unit.status = STATUS_EN_STOCK
        raise


def _load_ready(db: Session, trip_id: int) -> models.PreparedTrip:
    trip = (
        db.query(models.PreparedTrip)
        .options(joinedload(models.PreparedTrip.lines).joinedload(models.PreparedTripLine.item))
        .filter(models.PreparedTrip.id == trip_id)
        .first()
    )
    if not trip:
        raise HTTPException(status_code=404, detail="No está ese preparado")
    if trip.status != "ready":
        raise HTTPException(status_code=400, detail="Ese preparado ya no está listo")
    return trip


@router.get("")
def list_preparados(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    status: str = "ready",
):
    status_key = (status or "ready").strip().lower()
    if status_key not in ("ready", "taken", "cancelled", "all"):
        status_key = "ready"
    query = (
        db.query(models.PreparedTrip)
        .options(joinedload(models.PreparedTrip.lines).joinedload(models.PreparedTripLine.item))
        .order_by(models.PreparedTrip.created_at.desc(), models.PreparedTrip.id.desc())
    )
    if status_key != "all":
        query = query.filter(models.PreparedTrip.status == status_key)
    trips = query.limit(100).all()
    ready_count = (
        db.query(func.count(models.PreparedTrip.id))
        .filter(models.PreparedTrip.status == "ready")
        .scalar()
    )
    return {
        "data": [_serialize_trip(trip) for trip in trips],
        "ready_count": int(ready_count or 0),
    }


@router.get("/count")
def count_preparados(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    ready_count = (
        db.query(func.count(models.PreparedTrip.id))
        .filter(models.PreparedTrip.status == "ready")
        .scalar()
    )
    units = (
        db.query(func.coalesce(func.sum(models.PreparedTripLine.quantity), 0))
        .join(models.PreparedTrip, models.PreparedTrip.id == models.PreparedTripLine.trip_id)
        .filter(models.PreparedTrip.status == "ready")
        .scalar()
    )
    return {"ready_count": int(ready_count or 0), "units_count": int(units or 0)}


@router.post("")
def create_preparado(
    dto: PreparedCreateDTO,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    place = require_active_obra(db, dto.place)
    if not dto.lines:
        raise HTTPException(status_code=400, detail="Agregá al menos una línea")
    user_id = current_user["user_id"]
    user_name = get_user_name_by_id(db, user_id)
    pickup = (dto.pickup_person or "").strip() or None
    note = (dto.note or "").strip() or None
    name = (dto.name or "").strip() or None

    trip = models.PreparedTrip(
        place=place,
        name=name,
        prepared_by=user_name,
        pickup_person=pickup,
        note=note,
        status="ready",
        created_at=now(),
        user_id=user_id,
    )
    db.add(trip)
    db.flush()

    try:
        _apply_lines(db, trip, dto.lines)
        db.commit()
    except Exception:
        db.rollback()
        raise

    trip = _load_ready(db, trip.id)
    return _serialize_trip(trip)


@router.patch("/{trip_id}")
def update_preparado(
    trip_id: int,
    dto: PreparedUpdateDTO,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    trip = _load_ready(db, trip_id)
    try:
        if dto.pickup_person is not None:
            trip.pickup_person = (dto.pickup_person or "").strip() or None
        if dto.note is not None:
            trip.note = (dto.note or "").strip() or None
        if dto.place is not None:
            trip.place = require_active_obra(db, dto.place)
        if dto.name is not None:
            trip.name = (dto.name or "").strip() or None
        if dto.lines is not None:
            if not dto.lines:
                raise HTTPException(status_code=400, detail="Agregá al menos una línea")
            _release_trip_units(db, trip)
            trip.lines.clear()
            db.flush()
            _apply_lines(db, trip, dto.lines, exclude_trip_id=trip.id)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return _serialize_trip(_load_ready(db, trip_id))


@router.post("/{trip_id}/deshacer")
def undo_preparado(
    trip_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    trip = _load_ready(db, trip_id)
    for line in trip.lines or []:
        if line.unit_id:
            unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == line.unit_id).first()
            if unit and unit.status == STATUS_PREPARADA:
                unit.status = STATUS_EN_STOCK
    trip.status = "cancelled"
    trip.cancelled_at = now()
    db.commit()
    return {"ok": True, "id": trip.id}


@router.post("/{trip_id}/retirar")
def retirar_preparado(
    trip_id: int,
    dto: PreparedRetirarDTO,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    trip = _load_ready(db, trip_id)
    person = (dto.pickup_person or trip.pickup_person or "").strip()
    if not person:
        raise HTTPException(status_code=400, detail="Indicá quién lo retira")
    note = (dto.note if dto.note is not None else trip.note) or None
    note = (note or "").strip() or None
    user_id = current_user["user_id"]
    user_name = get_user_name_by_id(db, user_id)

    # Release unit holds back to en_stock so the normal retiro path can take them.
    for line in trip.lines or []:
        if line.unit_id:
            unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == line.unit_id).first()
            if unit and unit.status == STATUS_PREPARADA:
                unit.status = STATUS_EN_STOCK
    db.flush()

    moment = now()
    if dto.occurredAt:
        from historial import _occurred_at
        moment = _occurred_at(dto.occurredAt)

    viaje = models.Viaje(
        direction="retiro",
        person=person,
        place=trip.place,
        occurred_at=moment,
        user_id=user_id,
        note=note,
    )
    db.add(viaje)
    db.flush()

    try:
        for line in trip.lines or []:
            item = line.item or db.query(models.Item).filter(models.Item.id == line.item_id).first()
            if not item:
                raise HTTPException(status_code=404, detail="No está ese producto")
            codes = [line.code] if line.code else None
            no_return = category_is_consumable(db, item.category)
            force_quantity = (not item.track_units) and not line.unit_id and not (line.code or "").strip()
            _retirar_item(
                retiroDTO.RetiroDTO(
                    itemId=line.item_id,
                    amount=int(line.quantity or 1),
                    place=trip.place,
                    personWhoTook=person,
                    codes=codes,
                    noReturn=no_return,
                    note=note,
                    viajeId=viaje.id,
                    ignorePreparedTripId=trip.id,
                    forceQuantity=force_quantity,
                ),
                db,
                user_id,
                user_name,
            )
        trip.status = "taken"
        trip.taken_at = now()
        trip.pickup_person = person
        trip.note = note
        trip.viaje_id = viaje.id
        db.commit()
    except Exception:
        db.rollback()
        # Best-effort: if confirm failed after releasing holds, try keep them prepared
        trip = db.query(models.PreparedTrip).filter(models.PreparedTrip.id == trip_id).first()
        if trip and trip.status == "ready":
            for line in trip.lines or []:
                if line.unit_id:
                    unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == line.unit_id).first()
                    if unit and unit.status == STATUS_EN_STOCK:
                        unit.status = STATUS_PREPARADA
            db.commit()
        raise

    return {"ok": True, "id": trip_id, "viaje_id": viaje.id}
