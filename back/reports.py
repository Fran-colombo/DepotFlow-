from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

import models
from auth import get_current_user, require_admin
from database import get_db
from notifications import (
    REPORT_KINDS,
    dump_item_ids,
    dump_kinds,
    no_stock_lines,
    parse_item_ids,
    parse_kinds,
    pending_lines,
    seed_default_report,
    send_report,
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

    return {
        "item": {
            "id": item.id,
            "name": item.name,
            "category": item.category or "",
            "stock": stock,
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

    rows = (
        db.query(models.History.action, func.count(models.History.id), func.coalesce(func.sum(models.History.amountRetired), 0))
        .filter(
            func.date(models.History.date) >= start.isoformat(),
            func.date(models.History.date) <= end.isoformat(),
            or_(
                models.History.hideFromHistorial.is_(False),
                models.History.hideFromHistorial.is_(None),
            ),
        )
        .group_by(models.History.action)
        .all()
    )
    labels = {
        "retiro": "Retiros",
        "devolucion": "Devoluciones",
        "carga": "Ingresos / cargas",
        "traslado": "Traslados",
        "descarte": "Tirados",
        "no_volvio": "No volvió",
        "uso_galpon": "Usado en el galpón",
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
    return {
        "range": {"from": start.isoformat(), "to": end.isoformat()},
        "totals": totals,
    }


@router.get("/reports/analisis/stock-bajo")
def report_stock_bajo(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    threshold: int = Query(0, ge=0),
):
    require_admin(current_user)
    if threshold <= 0:
        lines = no_stock_lines(db)
        return {"threshold": 0, "data": lines}

    items = (
        db.query(models.Item)
        .filter(models.Item.status == 1, models.Item.actualAmount <= threshold)
        .order_by(models.Item.actualAmount.asc(), models.Item.name.asc())
        .all()
    )
    return {
        "threshold": threshold,
        "data": [
            {
                "item_id": item.id,
                "label": item.name or "Sin nombre",
                "subcategory": item.category or "Sin categoría",
                "amount": int(item.actualAmount or 0),
                "person": "Por cantidad" if not item.track_units else "Por código",
                "obra": "",
                "code": "",
                "note": "",
            }
            for item in items
        ],
    }


@router.get("/reports/analisis/pendientes")
def report_pendientes_resumen(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    lines = pending_lines(db)
    by_obra = defaultdict(lambda: {"amount": 0, "lines": 0})
    for line in lines:
        obra = line.get("obra") or "Sin obra"
        by_obra[obra]["amount"] += int(line.get("amount") or 0)
        by_obra[obra]["lines"] += 1
    return {
        "total_lines": len(lines),
        "total_amount": sum(int(line.get("amount") or 0) for line in lines),
        "by_obra": [
            {"obra": obra, **by_obra[obra]}
            for obra in sorted(by_obra.keys(), key=lambda name: name.lower())
        ],
        "data": lines[:200],
    }
