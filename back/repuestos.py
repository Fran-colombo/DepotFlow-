from datetime import datetime
from math import ceil
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session, joinedload

import models
from auth import get_current_user
from database import get_db
from item_categories import normalize_lookup
from item_service import ItemServiceError

router = APIRouter()
db_dependency = Annotated[Session, Depends(get_db)]
DEFAULT_PAGE_SIZE = 12
MAX_PAGE_SIZE = 50


def part_code_key(value) -> str:
    return "".join(ch for ch in str(value or "").upper() if ch.isalnum())


def _model_rows(raw) -> list[tuple[str, str]]:
    if raw is None:
        return []
    if isinstance(raw, str):
        pieces = [part.strip() for part in raw.replace(";", ",").split(",")]
    else:
        pieces = [str(part or "").strip() for part in raw]
    cleaned = []
    seen = set()
    for label in pieces:
        key = normalize_lookup(label)
        if not key or key in seen:
            continue
        seen.add(key)
        cleaned.append((label, key))
    return cleaned


def _field(raw, name: str) -> str:
    if isinstance(raw, dict):
        return str(raw.get(name) or "").strip()
    return str(getattr(raw, name, "") or "").strip()


def save_salvaged(db: Session, unit: models.ItemUnit, reason: str, model: str, rows, source_code: str):
    for raw in rows or []:
        name = _field(raw, "name")
        part = _field(raw, "part_number") or None
        modelos = raw.get("modelos") if isinstance(raw, dict) else getattr(raw, "modelos", None)
        listed = _model_rows(modelos)
        if not name and not part and not listed:
            continue
        if not name:
            raise ItemServiceError("Cada repuesto rescatado necesita un nombre")
        try:
            quantity = int(_field(raw, "quantity") or 1)
        except (TypeError, ValueError):
            quantity = 1
        if quantity < 1:
            quantity = 1
        spare = models.Repuesto(
            name=name,
            part_number=part,
            quantity=quantity,
            marca=_field(raw, "marca") or None,
            source_unit_id=unit.id,
            source_code=source_code,
            source_model=(model or "").strip() or None,
            reason=(reason or "").strip() or None,
            observation=_field(raw, "observation") or None,
            place=_field(raw, "place") or None,
            status="disponible",
            created_at=datetime.utcnow(),
        )
        db.add(spare)
        db.flush()
        for label, key in listed:
            db.add(models.RepuestoModelo(repuesto_id=spare.id, model_name=label, model_key=key))


def spare_public(spare: models.Repuesto) -> dict:
    return {
        "id": spare.id,
        "name": spare.name,
        "part_number": spare.part_number or "",
        "quantity": int(spare.quantity or 1),
        "marca": spare.marca or "",
        "source_code": spare.source_code or "",
        "source_model": spare.source_model or "",
        "reason": spare.reason or "",
        "observation": spare.observation or "",
        "place": spare.place or "",
        "status": spare.status,
        "modelos": list(dict.fromkeys(row.model_name for row in (spare.modelos or []))),
        "created_at": spare.created_at.isoformat() if spare.created_at else None,
    }


def _spare_matches(spare: models.Repuesto, model: str, name: str, part_number: str) -> bool:
    if spare.status != "disponible":
        return False
    code = part_code_key(part_number)
    spare_code = part_code_key(spare.part_number)
    if code and spare_code and code == spare_code:
        return True
    model_key = normalize_lookup(model)
    name_key = normalize_lookup(name)
    if not model_key or not name_key:
        return False
    if name_key != normalize_lookup(spare.name):
        return False
    return any(row.model_key == model_key for row in (spare.modelos or []))


def _dedupe(rows):
    seen = {}
    for row in rows:
        seen[row.id] = row
    return list(seen.values())


def _load_disponibles(db: Session):
    rows = (
        db.query(models.Repuesto)
        .options(joinedload(models.Repuesto.modelos))
        .filter(models.Repuesto.status == "disponible")
        .all()
    )
    return _dedupe(rows)


def replace_needs(db: Session, unit: models.ItemUnit, needs) -> list:
    db.query(models.PiezaNecesidad).filter(models.PiezaNecesidad.unit_id == unit.id).delete()
    saved = []
    for raw in needs or []:
        name = _field(raw, "name")
        part = _field(raw, "part_number") or None
        if not name and not part:
            continue
        if not name:
            raise ItemServiceError("Cada repuesto que hace falta necesita un nombre")
        row = models.PiezaNecesidad(unit_id=unit.id, name=name, part_number=part)
        db.add(row)
        saved.append(row)
    db.flush()
    return saved


def clear_needs(db: Session, unit: models.ItemUnit):
    db.query(models.PiezaNecesidad).filter(models.PiezaNecesidad.unit_id == unit.id).delete()


def hints_for_needs(disponibles, model: str, needs) -> list:
    found = []
    seen = set()
    for need in needs or []:
        name = need.name if hasattr(need, "name") else _field(need, "name")
        part = need.part_number if hasattr(need, "part_number") else _field(need, "part_number")
        for spare in disponibles:
            if spare.id in seen:
                continue
            if _spare_matches(spare, model, name, part):
                seen.add(spare.id)
                found.append(spare_public(spare))
    return found


def hints_by_unit(db: Session, units) -> dict:
    ids = [unit.id for unit in units if unit is not None]
    grouped = {unit_id: [] for unit_id in ids}
    if not ids:
        return {}
    rows = (
        db.query(models.PiezaNecesidad)
        .filter(models.PiezaNecesidad.unit_id.in_(ids))
        .order_by(models.PiezaNecesidad.id.asc())
        .all()
    )
    for row in rows:
        grouped.setdefault(row.unit_id, []).append(row)
    disponibles = _load_disponibles(db)
    result = {}
    for unit in units:
        needs = grouped.get(unit.id, [])
        hints = hints_for_needs(disponibles, unit.modelo or "", needs) if unit.is_broken else []
        result[unit.id] = {
            "modelo": unit.modelo or "",
            "needs": [{"name": row.name, "part_number": row.part_number or ""} for row in needs],
            "spare_hints": hints,
        }
    return result


def _all_spares(db: Session):
    rows = (
        db.query(models.Repuesto)
        .options(joinedload(models.Repuesto.modelos))
        .order_by(models.Repuesto.created_at.desc(), models.Repuesto.id.desc())
        .all()
    )
    return _dedupe(rows)


def compatibles_por_codigo(db: Session, codigo: str) -> dict:
    code = part_code_key(codigo)
    if not code:
        raise ItemServiceError("Indicá el código de pieza")
    rows = [spare for spare in _all_spares(db) if part_code_key(spare.part_number) == code]
    modelos = []
    seen = set()
    for spare in rows:
        for fit in spare.modelos or []:
            if fit.model_key in seen:
                continue
            seen.add(fit.model_key)
            modelos.append(fit.model_name)
    return {"codigo": codigo.strip(), "modelos": modelos, "repuestos": [spare_public(row) for row in rows]}


def compatibles_por_modelo(db: Session, modelo: str, repuesto: str) -> dict:
    model_key = normalize_lookup(modelo)
    name_key = normalize_lookup(repuesto)
    if not model_key or not name_key:
        raise ItemServiceError("Indicá el modelo y el repuesto")
    rows = _all_spares(db)
    seeds = []
    for spare in rows:
        if normalize_lookup(spare.name) != name_key:
            continue
        if any(fit.model_key == model_key for fit in (spare.modelos or [])):
            seeds.append(spare)
    codes = {part_code_key(spare.part_number) for spare in seeds if part_code_key(spare.part_number)}
    chosen = {spare.id: spare for spare in seeds}
    if codes:
        for spare in rows:
            if part_code_key(spare.part_number) in codes:
                chosen[spare.id] = spare
    modelos = []
    seen = set()
    for spare in chosen.values():
        for fit in spare.modelos or []:
            if fit.model_key == model_key or fit.model_key in seen:
                continue
            seen.add(fit.model_key)
            modelos.append(fit.model_name)
    return {
        "modelo": modelo.strip(),
        "repuesto": repuesto.strip(),
        "modelos": modelos,
        "repuestos": [spare_public(spare) for spare in chosen.values()],
    }


@router.get("/repuestos")
def list_repuestos(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    q: str = "",
    status: str = "",
    marca: str = "",
    place: str = "",
    page: int = Query(1, ge=1),
    page_size: int = Query(DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
):
    text = normalize_lookup(q)
    code = part_code_key(q)
    brand = normalize_lookup(marca)
    location = normalize_lookup(place)
    wanted = (status or "").strip()
    if wanted and wanted not in ("disponible", "usado"):
        raise HTTPException(status_code=400, detail="El estado tiene que ser disponible o usado")
    matched = []
    for spare in _all_spares(db):
        if wanted and spare.status != wanted:
            continue
        if brand and brand not in normalize_lookup(spare.marca):
            continue
        if location and location not in normalize_lookup(spare.place):
            continue
        if text or code:
            blob = " ".join([
                normalize_lookup(spare.name),
                normalize_lookup(spare.marca),
                normalize_lookup(spare.part_number),
                normalize_lookup(spare.source_model),
                normalize_lookup(spare.source_code),
                normalize_lookup(spare.reason),
                normalize_lookup(spare.observation),
                normalize_lookup(spare.place),
                " ".join(normalize_lookup(row.model_name) for row in (spare.modelos or [])),
            ])
            if text not in blob and (not code or code not in part_code_key(spare.part_number)):
                continue
        matched.append(spare)
    total_records = len(matched)
    size = page_size or DEFAULT_PAGE_SIZE
    total_pages = ceil(total_records / size) if size else 0
    if total_pages and page > total_pages:
        page = total_pages
    start = (page - 1) * size
    data = [spare_public(spare) for spare in matched[start:start + size]]
    return {
        "data": data,
        "pagination": {
            "page": page,
            "total_pages": total_pages or 1,
            "total_records": total_records,
            "page_size": size,
            "has_next": page < total_pages,
        },
    }


def _replace_modelos(db: Session, spare: models.Repuesto, modelos):
    db.query(models.RepuestoModelo).filter(models.RepuestoModelo.repuesto_id == spare.id).delete()
    for label, key in _model_rows(modelos):
        db.add(models.RepuestoModelo(repuesto_id=spare.id, model_name=label, model_key=key))


def _load_spare(db: Session, repuesto_id: int) -> models.Repuesto:
    spare = (
        db.query(models.Repuesto)
        .options(joinedload(models.Repuesto.modelos))
        .filter(models.Repuesto.id == repuesto_id)
        .first()
    )
    if not spare:
        raise HTTPException(status_code=404, detail="Repuesto no encontrado")
    return spare


class RepuestoCreateBody(BaseModel):
    name: str = ""
    part_number: Optional[str] = None
    quantity: Optional[int] = 1
    marca: Optional[str] = None
    modelos: list[str] = []
    observation: Optional[str] = None
    place: Optional[str] = None
    source_code: Optional[str] = None
    source_model: Optional[str] = None
    reason: Optional[str] = None


class RepuestoUpdateBody(BaseModel):
    name: Optional[str] = None
    part_number: Optional[str] = None
    quantity: Optional[int] = None
    marca: Optional[str] = None
    modelos: Optional[list[str]] = None
    observation: Optional[str] = None
    place: Optional[str] = None
    source_code: Optional[str] = None
    source_model: Optional[str] = None
    reason: Optional[str] = None


@router.post("/repuestos")
def create_repuesto(
    body: RepuestoCreateBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="El repuesto necesita un nombre")
    quantity = int(body.quantity or 1)
    if quantity < 1:
        quantity = 1
    spare = models.Repuesto(
        name=name,
        part_number=(body.part_number or "").strip() or None,
        quantity=quantity,
        marca=(body.marca or "").strip() or None,
        source_code=(body.source_code or "").strip() or None,
        source_model=(body.source_model or "").strip() or None,
        reason=(body.reason or "").strip() or None,
        observation=(body.observation or "").strip() or None,
        place=(body.place or "").strip() or None,
        status="disponible",
        created_at=datetime.utcnow(),
    )
    db.add(spare)
    db.flush()
    _replace_modelos(db, spare, body.modelos)
    db.commit()
    spare = _load_spare(db, spare.id)
    return spare_public(spare)


@router.put("/repuestos/{repuesto_id}")
def update_repuesto(
    repuesto_id: int,
    body: RepuestoUpdateBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    spare = _load_spare(db, repuesto_id)
    data = body.model_dump(exclude_unset=True)
    if "name" in data:
        name = (data["name"] or "").strip()
        if not name:
            raise HTTPException(status_code=400, detail="El repuesto necesita un nombre")
        spare.name = name
    if "part_number" in data:
        spare.part_number = (data["part_number"] or "").strip() or None
    if "quantity" in data:
        try:
            quantity = int(data["quantity"] or 1)
        except (TypeError, ValueError):
            quantity = 1
        spare.quantity = quantity if quantity >= 1 else 1
    if "marca" in data:
        spare.marca = (data["marca"] or "").strip() or None
    if "source_code" in data:
        spare.source_code = (data["source_code"] or "").strip() or None
    if "source_model" in data:
        spare.source_model = (data["source_model"] or "").strip() or None
    if "reason" in data:
        spare.reason = (data["reason"] or "").strip() or None
    if "observation" in data:
        spare.observation = (data["observation"] or "").strip() or None
    if "place" in data:
        spare.place = (data["place"] or "").strip() or None
    if "modelos" in data:
        _replace_modelos(db, spare, data["modelos"])
    db.commit()
    spare = _load_spare(db, repuesto_id)
    return spare_public(spare)


@router.get("/repuestos/compatibles")
def list_compatibles(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    codigo: str = "",
    modelo: str = "",
    repuesto: str = "",
):
    try:
        if (codigo or "").strip():
            return compatibles_por_codigo(db, codigo)
        if (modelo or "").strip() or (repuesto or "").strip():
            return compatibles_por_modelo(db, modelo, repuesto)
    except ItemServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)
    raise HTTPException(status_code=400, detail="Indicá un código de pieza, o un modelo y un repuesto")


@router.post("/repuestos/{repuesto_id}/usar")
def mark_repuesto_used(
    repuesto_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    spare = _load_spare(db, repuesto_id)
    spare.status = "usado"
    db.commit()
    db.refresh(spare)
    return spare_public(spare)
