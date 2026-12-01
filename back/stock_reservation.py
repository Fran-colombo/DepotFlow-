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


def available_quantity(
    db: Session,
    item: models.Item,
    exclude_trip_id: Optional[int] = None,
) -> int:
    """Cupo para líneas por cantidad (sin código), también en productos con piezas."""
    depot = int(item.actualAmount or 0)
    reserved = reserved_quantity(db, item.id, exclude_trip_id)
    return max(0, depot - reserved)
