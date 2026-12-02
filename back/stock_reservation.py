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
