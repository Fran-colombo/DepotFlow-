from datetime import datetime
from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

import models


def reserved_quantity(
    db: Session,
    item_id: int,
    exclude_trip_id: Optional[int] = None,
) -> int:
    query = (
        db.query(func.coalesce(func.sum(models.PreparedTripLine.quantity), 0))
        .join(models.PreparedTrip, models.PreparedTrip.id == models.PreparedTripLine.trip_id)
        .filter(
            models.PreparedTrip.status == "ready",
            models.PreparedTripLine.item_id == item_id,
            models.PreparedTripLine.unit_id.is_(None),
        )
    )
    if exclude_trip_id:
        query = query.filter(models.PreparedTrip.id != exclude_trip_id)
    return int(query.scalar() or 0)


def reserved_unit_quantity(
    db: Session,
    unit_id: int,
    exclude_trip_id: Optional[int] = None,
) -> int:
    query = (
        db.query(func.coalesce(func.sum(models.PreparedTripLine.quantity), 0))
        .join(models.PreparedTrip, models.PreparedTrip.id == models.PreparedTripLine.trip_id)
        .filter(
            models.PreparedTrip.status == "ready",
            models.PreparedTripLine.unit_id == unit_id,
        )
    )
    if exclude_trip_id:
        query = query.filter(models.PreparedTrip.id != exclude_trip_id)
    return int(query.scalar() or 0)


def reserved_item_quantities(db: Session, item_ids, exclude_trip_id: Optional[int] = None) -> dict:
    ids = [item_id for item_id in (item_ids or []) if item_id is not None]
    grouped = {item_id: 0 for item_id in ids}
    if not ids:
        return grouped
    query = (
        db.query(models.PreparedTripLine.item_id, func.coalesce(func.sum(models.PreparedTripLine.quantity), 0))
        .join(models.PreparedTrip, models.PreparedTrip.id == models.PreparedTripLine.trip_id)
        .filter(
            models.PreparedTrip.status == "ready",
            models.PreparedTripLine.item_id.in_(ids),
        )
    )
    if exclude_trip_id:
        query = query.filter(models.PreparedTrip.id != exclude_trip_id)
    for item_id, total in query.group_by(models.PreparedTripLine.item_id).all():
        grouped[item_id] = int(total or 0)
    return grouped


def reserved_unit_quantities(db: Session, unit_ids, exclude_trip_id: Optional[int] = None) -> dict:
    ids = [unit_id for unit_id in (unit_ids or []) if unit_id is not None]
    grouped = {unit_id: 0 for unit_id in ids}
    if not ids:
        return grouped
    query = (
        db.query(models.PreparedTripLine.unit_id, func.coalesce(func.sum(models.PreparedTripLine.quantity), 0))
        .join(models.PreparedTrip, models.PreparedTrip.id == models.PreparedTripLine.trip_id)
        .filter(
            models.PreparedTrip.status == "ready",
            models.PreparedTripLine.unit_id.in_(ids),
        )
    )
    if exclude_trip_id:
        query = query.filter(models.PreparedTrip.id != exclude_trip_id)
    for unit_id, total in query.group_by(models.PreparedTripLine.unit_id).all():
        grouped[unit_id] = int(total or 0)
    return grouped


def consume_prepared_quantity(
    db: Session,
    *,
    item_id: int,
    amount: int,
    unit_id: Optional[int] = None,
    exclude_trip_id: Optional[int] = None,
) -> int:
    """Baja líneas de preparados listos después de un retiro real, para que no queden reservadas."""
    left = int(amount or 0)
    if left <= 0 or not item_id:
        return 0
    query = (
        db.query(models.PreparedTripLine)
        .join(models.PreparedTrip, models.PreparedTrip.id == models.PreparedTripLine.trip_id)
        .filter(
            models.PreparedTrip.status == "ready",
            models.PreparedTripLine.item_id == item_id,
        )
        .order_by(models.PreparedTrip.created_at.asc(), models.PreparedTripLine.id.asc())
    )
    if unit_id:
        query = query.filter(models.PreparedTripLine.unit_id == unit_id)
    else:
        query = query.filter(models.PreparedTripLine.unit_id.is_(None))
    if exclude_trip_id:
        query = query.filter(models.PreparedTrip.id != exclude_trip_id)
    taken = 0
    touched = set()
    for line in query.all():
        if left <= 0:
            break
        have = int(line.quantity or 0)
        if have <= 0:
            db.delete(line)
            touched.add(line.trip_id)
            continue
        take = min(have, left)
        line.quantity = have - take
        left -= take
        taken += take
        touched.add(line.trip_id)
        if line.quantity <= 0:
            db.delete(line)
    db.flush()
    for trip_id in touched:
        trip = db.query(models.PreparedTrip).filter(models.PreparedTrip.id == trip_id).first()
        if not trip or trip.status != "ready":
            continue
        leftover = (
            db.query(func.count(models.PreparedTripLine.id))
            .filter(models.PreparedTripLine.trip_id == trip.id)
            .scalar()
        )
        if int(leftover or 0) <= 0:
            trip.status = "taken"
            trip.taken_at = trip.taken_at or datetime.utcnow()
    return taken


def available_inner_quantity(
    db: Session,
    unit: models.ItemUnit,
    exclude_trip_id: Optional[int] = None,
) -> int:
    inside = int(unit.quantity or 0)
    reserved = reserved_unit_quantity(db, unit.id, exclude_trip_id)
    return max(0, inside - reserved)


def available_quantity(
    db: Session,
    item: models.Item,
    exclude_trip_id: Optional[int] = None,
) -> int:
    """Cupo libre en depósito, descontando lo ya preparado."""
    depot = int(item.actualAmount or 0)
    reserved = reserved_item_quantities(db, [item.id], exclude_trip_id).get(item.id, 0)
    return max(0, depot - reserved)
