from collections import defaultdict
from datetime import date, datetime, timedelta
from io import BytesIO
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

import models
from auth import get_current_user, require_admin
from database import get_db
from item_service import pending_amounts
from notifications import (
    REPORT_KINDS,
    dump_item_ids,
    dump_kinds,
    parse_item_ids,
    parse_kinds,
    pending_lines,
    seed_default_report,
    send_report,
)
from unit_service import (
    REPAIR_PLACE,
    STATUS_CONSUMIDA,
    STATUS_EN_STOCK,
    STATUS_FUERA_DE_SERVICIO,
    STATUS_PREPARADA,
    STATUS_TIRADA,
    pending_places_by_unit,
)

router = APIRouter(prefix="/admin", tags=["reports"])
db_dependency = Annotated[Session, Depends(get_db)]


class ReportWriteDTO(BaseModel):
    name: str = Field(..., min_length=1)
    enabled: bool = True
    frequency: str = "monthly"
    combine: bool = True
    item_ids: list[int] = []
    kind: list[str] = ["pending"]


def _normalize_frequency(value: str) -> str:
    frequency = (value or "monthly").strip().lower()
    if frequency not in ("weekly", "monthly"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La frecuencia tiene que ser weekly o monthly",
        )
    return frequency


def _normalize_kinds(values) -> str:
    kinds = parse_kinds(values if isinstance(values, str) else dump_kinds(values))
    if not kinds or any(kind not in REPORT_KINDS for kind in kinds):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Elegí pendientes, rotos y/o sin stock",
        )
    return dump_kinds(kinds)


def _serialize(report: models.EmailReport) -> dict:
    last_sent = report.last_sent
    return {
        "id": report.id,
        "name": report.name,
        "enabled": bool(report.enabled),
        "frequency": report.frequency,
        "combine": bool(report.combine),
        "item_ids": parse_item_ids(report.item_ids),
        "kind": parse_kinds(report.kind),
        "last_sent": last_sent.isoformat() if last_sent else None,
    }


@router.get("/reports")
def list_reports(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    seed_default_report(db)
    rows = db.query(models.EmailReport).order_by(models.EmailReport.id.asc()).all()
    return {"data": [_serialize(row) for row in rows]}


@router.get("/reports/subcategories")
def list_report_subcategories(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    rows = (
        db.query(models.Item)
        .filter(models.Item.status == 1)
        .order_by(models.Item.category.asc(), models.Item.name.asc())
        .all()
    )
    return {
        "data": [
            {"id": item.id, "name": item.name, "category": item.category or ""}
            for item in rows
        ]
    }


@router.post("/reports")
def create_report(
    dto: ReportWriteDTO,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    report = models.EmailReport(
        name=dto.name.strip(),
        enabled=bool(dto.enabled),
        frequency=_normalize_frequency(dto.frequency),
        combine=bool(dto.combine),
        item_ids=dump_item_ids(dto.item_ids),
        kind=_normalize_kinds(dto.kind),
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    return _serialize(report)


@router.put("/reports/{report_id}")
def update_report(
    report_id: int,
    dto: ReportWriteDTO,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    report = db.query(models.EmailReport).filter(models.EmailReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="No está ese reporte")
    report.name = dto.name.strip()
    report.enabled = bool(dto.enabled)
    report.frequency = _normalize_frequency(dto.frequency)
    report.combine = bool(dto.combine)
    report.item_ids = dump_item_ids(dto.item_ids)
    report.kind = _normalize_kinds(dto.kind)
    db.commit()
    db.refresh(report)
    return _serialize(report)


@router.delete("/reports/{report_id}")
def delete_report(
    report_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    report = db.query(models.EmailReport).filter(models.EmailReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="No está ese reporte")
    db.delete(report)
    db.commit()
    return {"ok": True}


@router.post("/reports/{report_id}/send")
def send_report_now(
    report_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    report = db.query(models.EmailReport).filter(models.EmailReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="No está ese reporte")
    try:
        result = send_report(db, report, force=True)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc) or "No se pudo enviar") from exc
    if result.get("reason") == "email":
        raise HTTPException(
            status_code=400,
            detail="Falta configurar el mail (EMAIL_ADDRESS / EMAIL_PASSWORD / ADMIN_EMAIL)",
        )
    db.refresh(report)
    return {"report": _serialize(report), **result}


def _parse_day(value: Optional[str], fallback: date) -> date:
    raw = (value or "").strip()[:10]
    if not raw:
        return fallback
    try:
        return date.fromisoformat(raw)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Fecha inválida") from exc


def _history_day(value) -> Optional[date]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()
    except ValueError:
        return None


def _consumption_amount(history: models.History) -> int:
    action = history.action
    if action == models.ActionEnum.uso_galpon:
        return max(0, int(history.amountRetired or 0))
    if action == models.ActionEnum.no_volvio:
        return max(0, int(history.amountRetired or history.amountNotReturned or 0))
    if action == models.ActionEnum.retiro:
        if history.turnback and history.amountNotReturned is None:
            return max(0, int(history.amountRetired or 0))
        pending = max(0, int(history.amountNotReturned or 0))
        if history.turnback and pending == 0:
            return 0
        if pending > 0:
            return pending
        if history.turnback:
            return 0
        return max(0, int(history.amountRetired or 0))
    return 0


def _week_key(day: date) -> str:
    iso = day.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


def _month_key(day: date) -> str:
    return f"{day.year}-{day.month:02d}"


@router.get("/reports/analisis/consumo")
def report_consumo(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    item_id: int = Query(...),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
):
    require_admin(current_user)
    item = (
        db.query(models.Item)
        .filter(models.Item.id == item_id, models.Item.status == 1)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="No está ese producto")

    today = date.today()
    end = _parse_day(date_to, today)
    start = _parse_day(date_from, end - timedelta(days=179))
    if start > end:
        raise HTTPException(status_code=400, detail="Desde no puede ser después de Hasta")

    rows = (
        db.query(models.History)
        .filter(
            models.History.itemId == item.id,
            func.date(models.History.date) >= start.isoformat(),
            func.date(models.History.date) <= end.isoformat(),
            or_(
                models.History.hideFromHistorial.is_(False),
                models.History.hideFromHistorial.is_(None),
            ),
        )
        .order_by(models.History.date.asc(), models.History.id.asc())
        .all()
    )

    ingresos = 0
    ingresos_count = 0
    salidas = 0
    by_week = defaultdict(lambda: {"ingresos": 0, "salidas": 0})
    by_month = defaultdict(lambda: {"ingresos": 0, "salidas": 0})
    movements = []
    first_salida_day = None
    last_ingreso_day = None
    timeline = []

    for history in rows:
        day = _history_day(history.date)
        if not day:
            continue
        week = _week_key(day)
        month = _month_key(day)
        action = history.action.value if hasattr(history.action, "value") else str(history.action)
        qty = int(history.amountRetired or 0)
        if history.action == models.ActionEnum.carga and qty > 0:
            ingresos += qty
            ingresos_count += 1
            last_ingreso_day = day
            by_week[week]["ingresos"] += qty
            by_month[month]["ingresos"] += qty
            timeline.append({"day": day, "kind": "ingreso", "amount": qty})
            movements.append({
                "id": history.id,
                "date": history.date.isoformat() if history.date else None,
                "action": action,
                "amount": qty,
                "place": history.place or "",
                "person": history.personWhoTook or history.userName or "",
                "note": history.note or "",
                "kind": "ingreso",
            })
            continue
        consumed = _consumption_amount(history)
        if consumed > 0:
            salidas += consumed
            if first_salida_day is None:
                first_salida_day = day
            by_week[week]["salidas"] += consumed
            by_month[month]["salidas"] += consumed
            timeline.append({"day": day, "kind": "salida", "amount": consumed})
            movements.append({
                "id": history.id,
                "date": history.date.isoformat() if history.date else None,
                "action": action,
                "amount": consumed,
                "place": history.place or "",
                "person": history.personWhoTook or history.userName or "",
                "note": history.note or "",
                "kind": "salida",
            })

    range_days = max((end - start).days + 1, 1)
    stock = int(item.actualAmount or 0)

    # Ritmo desde el último ingreso; si no hay, desde la primera salida.
    # No usa el ancho del filtro de la pantalla.
    if last_ingreso_day is not None:
        anchor = last_ingreso_day
        anchor_kind = "ingreso"
    else:
        anchor = first_salida_day
        anchor_kind = "salida" if first_salida_day is not None else None

    salidas_since = 0
    ingresos_after = 0
    if anchor is not None:
        for event in timeline:
            if event["day"] < anchor:
                continue
            if event["kind"] == "salida":
                salidas_since += event["amount"]
            elif event["kind"] == "ingreso" and event["day"] > anchor:
                ingresos_after += event["amount"]

    stock_then = stock + salidas_since - ingresos_after
    consumed_net = max(0, stock_then - stock)
    active_end = min(end, today)
    active_days = max((active_end - anchor).days, 1) if anchor is not None else 0
    daily = (consumed_net / active_days) if anchor is not None and consumed_net > 0 else 0.0
    enough = bool(anchor) and (active_days >= 14 or ingresos_count >= 3 or salidas_since >= 3)
    days_left = None
    restock_on = None
    estimate_text = "Todavía poca data para estimar un restock."
    if anchor is None:
        estimate_text = "No hay ingresos ni salidas en el rango para estimar un restock."
    elif enough and daily > 0:
        days_left = int(stock / daily) if stock > 0 else 0
        restock_on = (today + timedelta(days=days_left)).isoformat()
        origin = (
            f"desde el ingreso del {anchor.isoformat()}"
            if anchor_kind == "ingreso"
            else f"desde la primera salida del {anchor.isoformat()}"
        )
        estimate_text = (
            f"Había {stock_then}, hoy {stock} ({consumed_net} de baja {origin}, "
            f"{active_days} día{'s' if active_days != 1 else ''}, ~{daily:.2f}/día). "
            f"{'Se acabaría hacia el ' + restock_on if stock > 0 else 'Ya no hay stock'}"
            f"{'' if stock <= 0 else f' (pedir restock en ~{days_left} días)'}."
        )
    elif enough and daily <= 0:
        estimate_text = (
            f"Desde el {anchor.isoformat()} el stock no bajó (había {stock_then}, hoy {stock}); "
            "no se puede estimar un restock."
        )

    pending = int(pending_amounts(db, [item.id]).get(item.id, 0))
    obras = _pending_places_by_item(db, [item.id]).get(item.id) or []
    total = int(item.totalAmount or 0)

    return {
        "item": {
            "id": item.id,
            "name": item.name,
            "category": item.category or "",
            "stock": stock,
            "depot": stock,
            "total": total,
            "pending": pending,
            "obras": obras,
            "track_units": bool(item.track_units),
        },
        "range": {"from": start.isoformat(), "to": end.isoformat(), "days": range_days},
        "totals": {
            "ingresos": ingresos,
            "ingresos_count": ingresos_count,
            "salidas": salidas,
        },
        "by_week": [
            {"key": key, **by_week[key]}
            for key in sorted(by_week.keys())
        ],
        "by_month": [
            {"key": key, **by_month[key]}
            for key in sorted(by_month.keys())
        ],
        "estimate": {
            "enough_data": enough,
            "anchor": anchor.isoformat() if anchor else None,
            "anchor_kind": anchor_kind,
            "stock_then": stock_then if anchor is not None else None,
            "consumed": consumed_net if anchor is not None else None,
            "active_days": active_days if anchor is not None else None,
            "daily_consumption": round(daily, 4),
            "days_left": days_left,
            "restock_on": restock_on,
            "text": estimate_text,
        },
        "movements": list(reversed(movements[-80:])),
    }


def _pending_places_by_item(db, item_ids):
    ids = [item_id for item_id in (item_ids or []) if item_id is not None]
    if not ids:
        return {}
    rows = (
        db.query(
            models.History.itemId,
            models.History.place,
            func.coalesce(func.sum(models.History.amountNotReturned), 0),
        )
        .filter(
            models.History.itemId.in_(ids),
            models.History.action == models.ActionEnum.retiro,
            models.History.turnback == False,
            models.History.amountNotReturned > 0,
        )
        .group_by(models.History.itemId, models.History.place)
        .all()
    )
    grouped = {}
    for item_id, place, quantity in rows:
        amount = int(quantity or 0)
        if amount <= 0:
            continue
        grouped.setdefault(item_id, []).append({"place": place or "Sin obra", "quantity": amount})
    return grouped


@router.get("/reports/analisis/movimientos")
def report_movimientos(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
):
    require_admin(current_user)
    today = date.today()
    end = _parse_day(date_to, today)
    start = _parse_day(date_from, end.replace(day=1))
    if start > end:
        raise HTTPException(status_code=400, detail="Desde no puede ser después de Hasta")

    base_filter = [
        func.date(models.History.date) >= start.isoformat(),
        func.date(models.History.date) <= end.isoformat(),
        or_(
            models.History.hideFromHistorial.is_(False),
            models.History.hideFromHistorial.is_(None),
        ),
    ]
    rows = (
        db.query(models.History.action, func.count(models.History.id), func.coalesce(func.sum(models.History.amountRetired), 0))
        .filter(*base_filter)
        .group_by(models.History.action)
        .all()
    )
    labels = {
        "retiro": "Retiros",
        "devolucion": "Devoluciones",
        "carga": "Ingresos / ajustes",
        "traslado": "Traslados",
        "descarte": "Tirados",
        "no_volvio": "No volvió",
        "uso_galpon": "Usado en el galpón",
        "transformacion": "Transformados",
    }
    totals = []
    for action, count, amount in rows:
        key = action.value if hasattr(action, "value") else str(action)
        totals.append({
            "action": key,
            "label": labels.get(key, key),
            "count": int(count or 0),
            "amount": int(amount or 0),
        })
    totals.sort(key=lambda row: row["label"])

    detail_rows = (
        db.query(models.History, models.Item.name, models.Item.category)
        .join(models.Item, models.Item.id == models.History.itemId)
        .filter(*base_filter)
        .order_by(models.History.date.desc(), models.History.id.desc())
        .limit(150)
        .all()
    )
    history_ids = [history.id for history, *_rest in detail_rows]
    pieces_by_history = defaultdict(list)
    if history_ids:
        links = (
            db.query(models.HistoryUnit, models.ItemUnit.code, models.ItemUnit.name)
            .join(models.ItemUnit, models.ItemUnit.id == models.HistoryUnit.unit_id)
            .filter(models.HistoryUnit.history_id.in_(history_ids))
            .all()
        )
        for link, code, piece_name in links:
            pieces_by_history[link.history_id].append({
                "code": code or "",
                "name": piece_name or "",
                "amount": int(link.amount or 0) or None,
            })

    details = []
    for history, item_name, category in detail_rows:
        action = history.action.value if hasattr(history.action, "value") else str(history.action)
        pieces = pieces_by_history.get(history.id) or []
        label = item_name or "Sin nombre"
        if len(pieces) == 1:
            piece = pieces[0]
            label = f"{piece['code']} - {piece['name']}" if piece["name"] else (piece["code"] or label)
        details.append({
            "id": history.id,
            "date": history.date.isoformat() if history.date else None,
            "action": action,
            "label": labels.get(action, action),
            "item_name": item_name or "",
            "category": category or "",
            "amount": int(history.amountRetired or 0),
            "place": history.place or "",
            "person": history.personWhoTook or history.userName or "",
            "note": history.note or "",
            "pieces": pieces,
        })

    return {
        "range": {"from": start.isoformat(), "to": end.isoformat()},
        "totals": totals,
        "details": details,
    }


@router.get("/reports/analisis/stock-bajo")
def report_stock_bajo(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    threshold: int = Query(0, ge=0),
):
    require_admin(current_user)
    limit = max(0, int(threshold or 0))
    items = (
        db.query(models.Item)
        .filter(models.Item.status == 1, models.Item.actualAmount <= limit)
        .order_by(models.Item.actualAmount.asc(), models.Item.name.asc())
        .all()
    )
    item_ids = [item.id for item in items]
    pending_by_item = pending_amounts(db, item_ids)
    places_by_item = _pending_places_by_item(db, item_ids)

    subcategories = []
    for item in items:
        depot = int(item.actualAmount or 0)
        pending = int(pending_by_item.get(item.id, 0))
        obras = places_by_item.get(item.id) or []
        if depot <= 0 and pending <= 0:
            status = "sin_stock"
            status_label = "Sin stock"
        elif depot <= 0 and pending > 0:
            status = "sin_deposito"
            status_label = "Sin stock en depósito"
        else:
            status = "bajo"
            status_label = "Stock bajo en depósito"
        subcategories.append({
            "kind": "subcategory",
            "item_id": item.id,
            "label": item.name or "Sin nombre",
            "category": item.category or "",
            "depot": depot,
            "total": int(item.totalAmount or 0),
            "pending": pending,
            "obras": obras,
            "track_units": bool(item.track_units),
            "status": status,
            "status_label": status_label,
        })

    units = (
        db.query(models.ItemUnit, models.Item)
        .join(models.Item, models.Item.id == models.ItemUnit.item_id)
        .filter(
            models.Item.status == 1,
            models.Item.track_units.is_(True),
            models.ItemUnit.status.notin_(["en_stock", "tirada", "consumida"]),
        )
        .order_by(models.Item.name.asc(), models.ItemUnit.code.asc())
        .all()
    )
    away_ids = [unit.id for unit, _item in units]
    places_by_unit = pending_places_by_unit(db, away_ids)
    pieces = []
    for unit, item in units:
        obras = places_by_unit.get(unit.id) or []
        pending_qty = sum(int(row.get("quantity") or 0) for row in obras)
        if pending_qty > 0:
            status = "sin_deposito"
            status_label = "Sin stock en depósito"
        elif unit.status == "fuera_de_servicio":
            status = "fuera"
            status_label = "Fuera de servicio"
        elif unit.status == "preparada":
            status = "preparada"
            status_label = "Preparada para retirar"
        else:
            status = "sin_stock"
            status_label = "Sin stock"
        pieces.append({
            "kind": "piece",
            "item_id": item.id,
            "unit_id": unit.id,
            "label": unit.name or unit.code or item.name,
            "code": unit.code or "",
            "category": item.category or "",
            "item_name": item.name or "",
            "status": status,
            "status_label": status_label,
            "unit_status": unit.status,
            "obras": obras,
            "pending": pending_qty,
        })

    return {
        "threshold": limit,
        "subcategories": subcategories,
        "pieces": pieces,
        "data": subcategories,
    }


@router.get("/reports/analisis/pendientes")
def report_pendientes_resumen(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    obra: Optional[str] = None,
):
    require_admin(current_user)
    lines = pending_lines(db)
    for line in lines:
        if line.get("date") is not None and hasattr(line["date"], "isoformat"):
            line["date"] = line["date"].isoformat()
    by_obra = defaultdict(lambda: {"amount": 0, "lines": 0})
    for line in lines:
        place = line.get("obra") or "Sin obra"
        by_obra[place]["amount"] += int(line.get("amount") or 0)
        by_obra[place]["lines"] += 1
    selected = (obra or "").strip()
    details = lines
    if selected:
        details = [line for line in lines if (line.get("obra") or "Sin obra") == selected]
    return {
        "total_lines": len(lines),
        "total_amount": sum(int(line.get("amount") or 0) for line in lines),
        "by_obra": [
            {"obra": place, **by_obra[place]}
            for place in sorted(by_obra.keys(), key=lambda name: name.lower())
        ],
        "selected_obra": selected or None,
        "data": details,
    }


def _inventario_place_label(place: str) -> str:
    name = (place or "").strip()
    if not name:
        return ""
    if name == REPAIR_PLACE or name.lower() in ("fuera de servicio", "en taller"):
        return "En reparación"
    return name


def _inventario_depot_label(item) -> str:
    zone = item.zone.name if item and item.zone else None
    shed = item.shed.name if item and item.shed else None
    return " · ".join([part for part in (shed, zone) if part]) or "En depósito"


def _inventario_unit_place(unit, item, places) -> str:
    if unit.status == STATUS_FUERA_DE_SERVICIO:
        return "En reparación"
    if unit.status == STATUS_PREPARADA:
        return "Preparado para retirar"
    if unit.status == STATUS_EN_STOCK:
        return _inventario_depot_label(item)
    names = [_inventario_place_label(row["place"]) for row in (places or []) if row.get("place")]
    names = [name for name in names if name]
    return " · ".join(dict.fromkeys(names)) if names else "En obra"


def _inventario_item_place(item, obras) -> str:
    names = [_inventario_place_label(row["place"]) for row in (obras or []) if row.get("place")]
    names = [name for name in names if name]
    depot = int(item.actualAmount or 0)
    depot_label = _inventario_depot_label(item)
    if depot > 0 and names:
        return f"{depot_label} · " + " · ".join(dict.fromkeys(names))
    if depot > 0:
        return depot_label
    if names:
        return " · ".join(dict.fromkeys(names))
    return "Sin stock"


def _inventario_row(
    *,
    family="herramienta",
    family_label="Máquina / herramienta",
    category="",
    subcategory="",
    name="",
    description="",
    code="",
    quantity=0,
    place="",
    item_id=None,
    unit_id=None,
    transport_id=None,
    depot=0,
    pending=0,
):
    return {
        "family": family,
        "family_label": family_label,
        "category": category or "",
        "subcategory": subcategory or name or "",
        "name": name or "Sin nombre",
        "description": (description or "").strip(),
        "code": code or "",
        "quantity": int(quantity or 0),
        "depot": int(depot or 0),
        "pending": int(pending or 0),
        "place": place or "",
        "detail": "",
        "item_id": item_id,
        "unit_id": unit_id,
        "transport_id": transport_id,
    }


def _inventario_fleet(db: Session) -> list:
    transports = db.query(models.Transport).order_by(models.Transport.kind.asc(), models.Transport.name.asc()).all()
    names = {row.id: row.name for row in transports}
    open_rows = (
        db.query(models.TransportUse)
        .filter(models.TransportUse.returned_at.is_(None))
        .all()
    )
    open_by_id = {}
    for use in open_rows:
        open_by_id[use.transport_id] = use
        if use.cart_id:
            open_by_id[use.cart_id] = use
        if use.with_transport_id:
            open_by_id.setdefault(use.with_transport_id, use)
    repair_place_by_id = {
        row.transport_id: (row.place or "").strip()
        for row in (
            db.query(models.TransportRepair)
            .filter(models.TransportRepair.returned_at.is_(None))
            .all()
        )
    }
    fleet = []
    for row in transports:
        use = open_by_id.get(row.id)
        if row.in_repair:
            workshop = repair_place_by_id.get(row.id) or ""
            place = f"En reparación · {workshop}" if workshop else "En reparación"
        elif use:
            obra = (use.obra or "").strip()
            if obra:
                place = obra
            elif use.cart_id == row.id or use.with_transport_id == row.id:
                place = names.get(use.transport_id) or "Fuera"
            else:
                place = "Fuera"
        else:
            place = "En depósito"
        family = "auto" if row.kind == "auto" else "carro"
        fleet.append(_inventario_row(
            family=family,
            family_label="Auto" if family == "auto" else "Carro",
            category="Autos" if family == "auto" else "Carros",
            subcategory="Autos" if family == "auto" else "Carros",
            name=row.name or "",
            code=row.plate or "",
            quantity=1,
            depot=0 if use or row.in_repair else 1,
            pending=1 if use or row.in_repair else 0,
            place=place,
            transport_id=row.id,
        ))
    return fleet


def _inventario_payload(db: Session) -> dict:
    items = (
        db.query(models.Item)
        .options(joinedload(models.Item.zone), joinedload(models.Item.shed))
        .filter(models.Item.status == 1)
        .order_by(models.Item.category.asc(), models.Item.name.asc())
        .all()
    )
    qty_items = [item for item in items if not item.track_units]
    qty_ids = [item.id for item in qty_items]
    pending_by_item = pending_amounts(db, qty_ids)
    obras_by_item = _pending_places_by_item(db, qty_ids)

    coded_ids = [item.id for item in items if item.track_units]
    units_by_item = defaultdict(list)
    units = []
    if coded_ids:
        units = (
            db.query(models.ItemUnit)
            .filter(
                models.ItemUnit.item_id.in_(coded_ids),
                models.ItemUnit.status.notin_([STATUS_TIRADA, STATUS_CONSUMIDA]),
            )
            .order_by(models.ItemUnit.code.asc())
            .all()
        )
    for unit in units:
        units_by_item[unit.item_id].append(unit)
    places_by_unit = pending_places_by_unit(db, [unit.id for unit in units])

    tools = []
    detail = []
    for item in items:
        item_name = item.name or "Sin nombre"
        item_description = (item.description or "").strip()
        if item.track_units:
            quantity = 0
            depot = 0
            pending = 0
            places = []
            depot_label = _inventario_depot_label(item)
            for unit in units_by_item.get(item.id) or []:
                unit_places = places_by_unit.get(unit.id) or []
                out = sum(int(row.get("quantity") or 0) for row in unit_places)
                unit_name = (unit.name or "").strip() or item_name
                unit_description = (unit.description or "").strip() or item_description
                if item.inner_quantity:
                    leftover = int(unit.quantity or 0)
                    qty = leftover + out
                    if qty <= 0:
                        continue
                    quantity += qty
                    depot += leftover
                    pending += out
                    if leftover > 0:
                        detail.append(_inventario_row(
                            category=item.category,
                            subcategory=item_name,
                            name=unit_name,
                            description=unit_description,
                            code=unit.code or "",
                            quantity=leftover,
                            place=depot_label,
                            item_id=item.id,
                            unit_id=unit.id,
                        ))
                    for row in unit_places:
                        amount = int(row.get("quantity") or 0)
                        if amount <= 0:
                            continue
                        detail.append(_inventario_row(
                            category=item.category,
                            subcategory=item_name,
                            name=unit_name,
                            description=unit_description,
                            code=unit.code or "",
                            quantity=amount,
                            place=_inventario_place_label(row.get("place") or "") or "En obra",
                            item_id=item.id,
                            unit_id=unit.id,
                        ))
                else:
                    qty = 1
                    quantity += qty
                    if unit.status == STATUS_EN_STOCK:
                        depot += qty
                    else:
                        pending += qty
                    place = _inventario_unit_place(unit, item, unit_places)
                    places.append(place)
                    detail.append(_inventario_row(
                        category=item.category,
                        subcategory=item_name,
                        name=unit_name,
                        description=unit_description,
                        code=unit.code or "",
                        quantity=qty,
                        place=place,
                        item_id=item.id,
                        unit_id=unit.id,
                    ))
                if item.inner_quantity:
                    places.append(_inventario_unit_place(unit, item, unit_places))
            if quantity <= 0:
                continue
            place = " · ".join(dict.fromkeys(part for part in places if part))
        else:
            depot = int(item.actualAmount or 0)
            pending = int(pending_by_item.get(item.id, 0))
            quantity = max(int(item.totalAmount or 0), depot + pending)
            if quantity <= 0:
                continue
            place = _inventario_item_place(item, obras_by_item.get(item.id) or [])
            depot_label = _inventario_depot_label(item)
            if depot > 0:
                detail.append(_inventario_row(
                    category=item.category,
                    subcategory=item_name,
                    name=item_name,
                    description=item_description,
                    quantity=depot,
                    place=depot_label,
                    item_id=item.id,
                ))
            for row in obras_by_item.get(item.id) or []:
                amount = int(row.get("quantity") or 0)
                if amount <= 0:
                    continue
                detail.append(_inventario_row(
                    category=item.category,
                    subcategory=item_name,
                    name=item_name,
                    description=item_description,
                    quantity=amount,
                    place=_inventario_place_label(row.get("place") or "") or "En obra",
                    item_id=item.id,
                ))
        tools.append(_inventario_row(
            category=item.category,
            subcategory=item_name,
            name=item_name,
            description=item_description,
            code=item.code_prefix or "",
            quantity=quantity,
            depot=depot,
            pending=pending,
            place=place,
            item_id=item.id,
        ))
    tools.sort(key=lambda row: (
        (row.get("category") or "").lower(),
        (row.get("name") or "").lower(),
    ))
    detail.sort(key=lambda row: (
        (row.get("category") or "").lower(),
        (row.get("subcategory") or "").lower(),
        (row.get("name") or "").lower(),
        (row.get("code") or "").lower(),
        (row.get("place") or "").lower(),
    ))

    fleet = _inventario_fleet(db)
    rows = tools + fleet
    detail_rows = detail + fleet
    autos = [row for row in fleet if row["family"] == "auto"]
    carros = [row for row in fleet if row["family"] == "carro"]
    return {
        "excluded": "tirados y usados",
        "totals": {
            "herramientas": len(tools),
            "autos": len(autos),
            "carros": len(carros),
            "todo": len(rows),
            "cantidad": sum(int(row.get("quantity") or 0) for row in rows),
        },
        "detail_totals": {
            "herramientas": len(detail),
            "autos": len(autos),
            "carros": len(carros),
            "todo": len(detail_rows),
            "cantidad": sum(int(row.get("quantity") or 0) for row in detail_rows),
        },
        "data": rows,
        "detail": detail_rows,
        "herramientas": tools,
        "autos": autos,
        "carros": carros,
    }


def _write_inventario_sheet(wb, title, headers, rows, values_of, widths):
    sheet = wb.active if wb.active.title == "Sheet" and wb.active["A1"].value is None else wb.create_sheet(title)
    sheet.title = title
    header_fill = PatternFill("solid", fgColor="228BE6")
    header_font = Font(bold=True, color="FFFFFF")
    wrap = Alignment(wrap_text=True, vertical="top")
    desc_col = next((index for index, header in enumerate(headers, start=1) if header == "Descripción"), None)
    for col, header in enumerate(headers, start=1):
        cell = sheet.cell(1, col, header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", wrap_text=True)
    for index, row in enumerate(rows, start=2):
        values = list(values_of(row))
        for col, value in enumerate(values, start=1):
            cell = sheet.cell(index, col, value)
            if col == desc_col:
                cell.alignment = wrap
        if desc_col:
            text = str(values[desc_col - 1] or "")
            width = max(int(widths[desc_col - 1] or 40), 12)
            approx = max(1, -(-len(text) // (width + 2)))
            lines = approx + text.count("\n")
            if lines > 1:
                sheet.row_dimensions[index].height = min(90, 15 * lines)
    last = get_column_letter(len(headers))
    sheet.auto_filter.ref = f"A1:{last}{max(len(rows) + 1, 1)}"
    sheet.freeze_panes = "A2"
    for col, width in enumerate(widths, start=1):
        sheet.column_dimensions[get_column_letter(col)].width = width
    return sheet


def _inventario_excel(payload: dict) -> BytesIO:
    wb = Workbook()
    grouped_headers = ["Tipo", "Categoría", "Subcategoría", "Descripción", "Prefijo / patente", "Cantidad total", "Dónde está"]
    detail_headers = ["Tipo", "Categoría", "Subcategoría", "Nombre", "Descripción", "Código / patente", "Cantidad", "Dónde está"]

    def grouped_values(row):
        return [
            row.get("family_label") or "",
            row.get("category") or "",
            row.get("name") or "",
            row.get("description") or "",
            row.get("code") or "",
            int(row.get("quantity") or 0),
            row.get("place") or "",
        ]

    def detail_values(row):
        return [
            row.get("family_label") or "",
            row.get("category") or "",
            row.get("subcategory") or row.get("name") or "",
            row.get("name") or "",
            row.get("description") or "",
            row.get("code") or "",
            int(row.get("quantity") or 0),
            row.get("place") or "",
        ]

    _write_inventario_sheet(
        wb,
        "Por subcategoría",
        grouped_headers,
        payload.get("data") or [],
        grouped_values,
        [24, 28, 40, 48, 22, 16, 36],
    )
    _write_inventario_sheet(
        wb,
        "Detalle",
        detail_headers,
        payload.get("detail") or [],
        detail_values,
        [24, 28, 36, 36, 48, 22, 12, 36],
    )
    buffer = BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer


@router.get("/reports/analisis/inventario")
def report_inventario(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    return _inventario_payload(db)


@router.get("/reports/analisis/inventario/excel")
def report_inventario_excel(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    payload = _inventario_payload(db)
    buffer = _inventario_excel(payload)
    filename = f"inventario_{datetime.now().strftime('%Y%m%d')}.xlsx"
    return StreamingResponse(
        buffer,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
