from fastapi import FastAPI, HTTPException, Query, status, Depends, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from io import BytesIO
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
import models
import observations
import shed
import movements
import logging
import threading
import os
import admin
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session, contains_eager
from typing import Annotated, Optional
from datetime import datetime
from math import ceil
from database import get_db, engine, ensure_zone_schema, SessionLocal, ensure_phone_unique_index, ensure_telegram_unique_index, ensure_inventory_schema
import pytz 
from dtos.itemResponseDTO import ItemResponseDTO
from dtos.deleteItemDTO import DeleteItemDTO, ResponseFakeDeleteDTO
import dtos.itemToCreateDTO as itemDTO
from historial import router, split_grouped_returns, _occurred_at
from auth import (
    get_current_user,
    get_user_name_by_id,
    has_admin_access,
    router as auth_router,
    validate_secret_key,
)
from notifications import NotificationService, enviar_mail_fallo_borrado, seed_default_report
import zones
from seed_admin import seed_admin_from_env
from item_service import ItemServiceError, adjust_item_stock, create_item, item_unplaced_amount, pending_amounts, unplaced_amount
from stock_reservation import reserved_item_quantities, reserved_unit_quantities
from zone_stock import empty_duplicate_filter, item_ids_in_zone, location_zone_label, places_by_item_ids
from item_import import build_import_template, import_items_from_excel, record_carga
from item_transfer import (
    ExportChecklistRequest,
    build_transfer_checklist,
    resolve_export_items,
    update_items_from_excel,
)
from whatsapp.router import router as whatsapp_router
from telegram.bot import router as telegram_router, start_telegram_bot
from item_images import router as item_images_router, delete_stored_image, photo_counts, stored_image_path
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.pdfgen import canvas
import categories
import obras
import empleados
import existencias
import sysadmin
import transportes
import reports
import preparados
from ficha_identidad import (
    IDENTITY_SIN_IDENTIFICAR,
    exigir_identidad,
    guardar_identidad,
    identity_pending,
    category_names_que_piden_ficha,
    leer_extras,
)
from item_categories import category_is_consumable, category_is_repairable, category_units_by_name, normalize_lookup, seed_categories
from pydantic import BaseModel
from observations import add_unit_observation
from search_text import search_matches, search_rank, search_terms, search_tokens
from unit_service import (
    REPAIR_PLACE,
    apply_piece_profile,
    breaks_by_unit,
    sync_breakage,
    create_units_for_item,
    discard_unit,
    transform_unit,
    find_unit_by_code,
    change_item_counting,
    identify_current_stock,
    histories_by_unit,
    last_unit_movement,
    peek_codes,
    depot_zones_by_unit,
    pending_places_by_unit,
    reassign_unit_subcategory,
    set_unit_depot_zones,
    suggest_prefix,
)
from dotenv import load_dotenv

load_dotenv()

_debug = os.getenv("DEBUG", "").strip().lower() in ("1", "true", "yes")
logging.basicConfig(level=logging.DEBUG if _debug else logging.INFO)
logger = logging.getLogger(__name__)

validate_secret_key()

LOCAL_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]

app = FastAPI(
    docs_url="/docs" if _debug else None,
    redoc_url="/redoc" if _debug else None,
    openapi_url="/openapi.json" if _debug else None,
)

_raw_origins = os.getenv("ALLOWED_ORIGINS", "").strip()
if not _raw_origins or _raw_origins == "*":
    if _raw_origins == "*":
        logger.warning("ALLOWED_ORIGINS=* no es compatible con credenciales; se usan orígenes locales.")
    _allow_origins = LOCAL_ORIGINS
    _allow_credentials = True
else:
    _allow_origins = [origin.strip() for origin in _raw_origins.split(",") if origin.strip()]
    _allow_credentials = True

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allow_origins,
    allow_credentials=_allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"]
)


app.include_router(router)
app.include_router(auth_router)
app.include_router(observations.router)
app.include_router(shed.router)
app.include_router(movements.router)
app.include_router(admin.router)
app.include_router(zones.router)
app.include_router(whatsapp_router)
app.include_router(telegram_router)
app.include_router(item_images_router)
app.include_router(categories.router)
app.include_router(obras.router)
app.include_router(empleados.router)
app.include_router(existencias.router)
app.include_router(sysadmin.router)
app.include_router(transportes.router)
app.include_router(reports.router)
app.include_router(preparados.router)
import repuestos
import tecnica
import catalogo
app.include_router(repuestos.router)
app.include_router(tecnica.router)
app.include_router(catalogo.router)

models.Base.metadata.create_all(bind=engine)
ensure_zone_schema()
ensure_inventory_schema()
_seed_db = SessionLocal()
try:
    seed_categories(_seed_db)
    from obras import seed_obras_from_history
    seed_obras_from_history(_seed_db)
    from catalogo import seed_catalogo
    seed_catalogo(_seed_db)
finally:
    _seed_db.close()
try:
    from whatsapp.phone import canonicalize_stored_phones
    _phone_db = SessionLocal()
    try:
        canonicalize_stored_phones(_phone_db)
    finally:
        _phone_db.close()
except Exception:
    logger.exception("No se pudieron normalizar teléfonos de usuarios")
ensure_phone_unique_index()
ensure_telegram_unique_index()
seed_admin_from_env()
seed_default_report()

item_dependency = Annotated[Session, Depends(get_db)]

@app.on_event("startup")
def startup_event():
    if not hasattr(app, 'notification_thread'):
        app.notification_thread = threading.Thread(
            target=NotificationService.run_scheduler,
            daemon=True
        )
        app.notification_thread.start()
    if not getattr(app, "telegram_started", False):
        start_telegram_bot()
        app.telegram_started = True
    try:
        history_db = SessionLocal()
        try:
            split_grouped_returns(history_db)
        finally:
            history_db.close()
    except Exception:
        logger.exception("No se pudo normalizar el historial agrupado")

TIMEZONE = pytz.timezone('America/Argentina/Buenos_Aires')

def now():
    """Devuelve la fecha/hora actual en la zona horaria de Buenos Aires"""
    return datetime.now(TIMEZONE)



DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 100
MAX_EXCEL_BYTES = 5 * 1024 * 1024

@app.get("/", response_model=dict)
def read_items(
    db: Session = Depends(get_db),
    current_user: Annotated[dict, Depends(get_current_user)] = None,
    name: Optional[str] = None,
    category: Optional[str] = None,
    shed_id: Optional[int] = None,
    zone_id: Optional[int] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(DEFAULT_PAGE_SIZE, le=MAX_PAGE_SIZE)
):
    try:
        query = (
            db.query(models.Item)
            .outerjoin(models.Shed, models.Item.shed_id == models.Shed.id)
            .outerjoin(models.Zone, models.Item.zone_id == models.Zone.id)
            .options(contains_eager(models.Item.zone))
            .filter(models.Item.status == 1)
            .filter(empty_duplicate_filter())
        )

        if category:
            query = query.filter(models.Item.category.ilike(f"%{category}%"))
        if shed_id:
            query = query.filter(models.Item.shed_id == shed_id)
        if zone_id:
            query = query.filter(
                or_(
                    models.Item.zone_id == zone_id,
                    models.Item.id.in_(item_ids_in_zone(db, zone_id)),
                )
            )

        name_query = (name or "").strip()
        ranked_search = bool(search_tokens(name_query))
        if ranked_search:
            term_filters = []
            for term in search_terms(name_query)[:12]:
                like = f"%{term}%"
                term_filters.extend([
                    models.Item.name.ilike(like),
                    models.Item.aliases.ilike(like),
                    models.Item.description.ilike(like),
                    models.Item.category.ilike(like),
                ])
            unit_ids = (
                db.query(models.ItemUnit.item_id)
                .filter(or_(*[
                    models.ItemUnit.code.ilike(f"%{term}%")
                    for term in search_terms(name_query)[:12]
                ]))
            )
            query = query.filter(or_(*term_filters, models.Item.id.in_(unit_ids)))
            candidates = query.order_by(
                models.Shed.name.asc().nullslast(),
                models.Zone.name.asc().nullslast(),
                models.Item.name.asc(),
            ).limit(400).all()
            texts, codes = _unit_search_bits(db, [item.id for item in candidates])
            shed_names = {row.id: row.name or "" for row in db.query(models.Shed).all()}
            ranked = []
            for item in candidates:
                score = _item_search_score(
                    item, name_query, texts.get(item.id, []), codes.get(item.id, [])
                )
                if score is None:
                    continue
                zone_name = item.zone.name if item.zone else ""
                ranked.append((
                    score,
                    shed_names.get(item.shed_id, ""),
                    zone_name,
                    item.name or "",
                    item,
                ))
            ranked.sort(key=lambda row: (-row[0], row[1], row[2], row[3]))
            total_records = len(ranked)
            items = [row[4] for row in ranked[(page - 1) * page_size: page * page_size]]
        else:
            total_records = query.count()
            items = query.order_by(
                models.Shed.name.asc().nullslast(),
                models.Zone.name.asc().nullslast(),
                models.Item.name.asc(),
            ).offset((page - 1) * page_size).limit(page_size).all()

        total_pages = ceil(total_records / page_size) if page_size else 0

        consumable_keys = {
            normalize_lookup(category.name)
            for category in db.query(models.Category).filter(models.Category.is_consumable == True).all()
        }
        repairable_keys = {
            normalize_lookup(category.name)
            for category in db.query(models.Category).filter(
                models.Category.is_repairable == True,
                models.Category.is_consumable == False,
            ).all()
        }
        unit_by_category = category_units_by_name(db)
        from unit_service import sync_inner_depot
        healed = False
        for item in items:
            if item.inner_quantity and sync_inner_depot(db, item):
                healed = True
        if healed:
            db.commit()
        pending_by_item = pending_amounts(db, [item.id for item in items])
        reserved_by_item = reserved_item_quantities(db, [item.id for item in items])
        places_map = places_by_item_ids(db, items)

        data = []
        for item in items:
            dto = ItemResponseDTO.model_validate(item)
            dto.reserved_amount = int(reserved_by_item.get(item.id, 0) or 0)
            dto.missing_amount = unplaced_amount(item, pending_by_item.get(item.id, 0))
            dto.depot_zones = places_map.get(item.id) or []
            dto.zone_name = location_zone_label(
                dto.depot_zones,
                item.zone.name if item.zone else None,
            ) or None
            dto.has_image = bool(item.image_filename)
            dto.track_units = bool(item.track_units)
            dto.inner_quantity = bool(item.inner_quantity)
            dto.is_consumable = normalize_lookup(item.category) in consumable_keys
            dto.is_repairable = (
                normalize_lookup(item.category) in repairable_keys and not dto.is_consumable
            )
            dto.unit = unit_by_category.get(normalize_lookup(item.category), "unidad")
            data.append(dto)

        return {
            "data": data,
            "pagination": {
                "total_records": total_records,
                "total_pages": total_pages,
                "current_page": page,
                "page_size": page_size,
                "has_next": page < total_pages,
                "has_previous": page > 1
            }
        }

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Error al obtener items: {str(e)}"
        )

@app.get("/search")
def searchItems(
    name: str,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    if not search_tokens(name):
        return []
    term_filters = []
    for term in search_terms(name)[:12]:
        like = f"%{term}%"
        term_filters.extend([
            models.Item.name.ilike(like),
            models.Item.aliases.ilike(like),
            models.Item.description.ilike(like),
            models.Item.category.ilike(like),
        ])
    unit_ids = (
        db.query(models.ItemUnit.item_id)
        .filter(or_(*[
            models.ItemUnit.code.ilike(f"%{term}%")
            for term in search_terms(name)[:12]
        ]))
    )
    items = (
        db.query(models.Item)
        .filter(
            models.Item.status == 1,
            empty_duplicate_filter(),
            or_(*term_filters, models.Item.id.in_(unit_ids)),
        )
        .limit(400)
        .all()
    )
    texts, codes = _unit_search_bits(db, [item.id for item in items])
    ranked = []
    for item in items:
        score = _item_search_score(item, name, texts.get(item.id, []), codes.get(item.id, []))
        if score is None:
            continue
        ranked.append((score, item.name or "", item))
    ranked.sort(key=lambda row: (-row[0], row[1]))
    return [
        {"id": item.id, "name": item.name, "category": item.category}
        for _score, _name, item in ranked
    ]


def _unit_search_bits(db, item_ids):
    texts = {}
    codes = {}
    ids = [item_id for item_id in item_ids if item_id is not None]
    if not ids:
        return texts, codes
    rows = (
        db.query(
            models.ItemUnit.item_id,
            models.ItemUnit.code,
            models.ItemUnit.name,
            models.ItemUnit.description,
        )
        .filter(
            models.ItemUnit.item_id.in_(ids),
            models.ItemUnit.status != "tirada",
        )
        .all()
    )
    for item_id, code, unit_name, description in rows:
        texts.setdefault(item_id, []).extend([code or "", unit_name or "", description or ""])
        if code:
            codes.setdefault(item_id, []).append(code)
    return texts, codes


def _item_search_score(item, query, extra, codes):
    parts = [item.name, item.description, item.category, item.aliases, *extra]
    if not search_matches(query, *parts):
        return None
    score = search_rank(query, *parts)
    for code in codes:
        score = max(score, search_rank(query, *parts, code=code))
    return score


def getItemById(item_id: int, db: item_dependency):
    item = db.query(models.Item).filter(models.Item.id == item_id).first()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Item not found"
        )
    return item.name


def _stock_entry_mode(value: Optional[str]) -> str:
    mode = (value or "ingreso").strip().lower()
    return "ajuste" if mode == "ajuste" else "ingreso"


def _item_shed_place(item) -> str:
    shed = getattr(item, "shed", None)
    if shed and getattr(shed, "name", None):
        return shed.name
    return ""


def _record_stock_entry(
    db,
    item,
    quantity: int,
    current_user: dict,
    stock_entry: Optional[str],
    entry_note: Optional[str],
    entry_person: Optional[str],
    commit: bool = True,
    occurred_at=None,
):
    if quantity is None or int(quantity) <= 0:
        return None
    mode = _stock_entry_mode(stock_entry)
    return record_carga(
        db,
        item,
        int(quantity),
        current_user,
        entry_person or "",
        _item_shed_place(item),
        note=entry_note,
        hide_from_historial=(mode == "ajuste"),
        occurred_at=occurred_at,
        commit=commit,
    )


@app.post("/")
def createItem(
    item: itemDTO.ItemCreateDTO,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    try:
        created = create_item(
            db,
            name=item.name,
            description=item.description,
            category=item.category,
            quantity=item.quantity,
            zone_id=item.zone_id,
            shed_id=item.shed_id,
            track_units=item.track_units,
            inner_quantity=item.inner_quantity,
            codes=item.codes,
            code_prefix=item.code_prefix,
            aliases=item.aliases,
        )
        if not item.track_units and (item.quantity or 0) > 0:
            db.refresh(created)
            _record_stock_entry(
                db,
                created,
                item.quantity,
                current_user,
                item.stock_entry,
                item.entry_note,
                item.entry_person,
                occurred_at=_occurred_at(getattr(item, "occurredAt", None)),
            )
        return {
            "id": created.id,
            "name": created.name,
            "category": created.category,
            "track_units": bool(created.track_units),
            "inner_quantity": bool(created.inner_quantity),
            "code_prefix": created.code_prefix,
            "codes": list(getattr(created, "_created_codes", []) or []),
        }
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@app.get("/items/import/template")
def download_items_import_template(
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    content = build_import_template(db)
    return StreamingResponse(
        BytesIO(content),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": "attachment; filename=plantilla_carga_inventario.xlsx"
        },
    )


@app.post("/items/import")
async def import_items_excel(
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    file: UploadFile = File(...),
):
    filename = (file.filename or "").lower()
    if not filename.endswith(".xlsx"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo debe ser un Excel (.xlsx)",
        )

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo está vacío",
        )
    if len(file_bytes) > MAX_EXCEL_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El Excel no puede superar 5 MB",
        )

    try:
        return import_items_from_excel(db, file_bytes, current_user)
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@app.post("/items/export/traslado")
def export_transfer_checklist(
    payload: ExportChecklistRequest,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    try:
        content = build_transfer_checklist(db, resolve_export_items(payload))
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)

    filename = f"traslado_stock_{datetime.now(TIMEZONE).strftime('%Y%m%d')}.xlsx"
    return StreamingResponse(
        BytesIO(content),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@app.post("/items/import/update")
async def import_items_update_excel(
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    file: UploadFile = File(...),
):
    filename = (file.filename or "").lower()
    if not filename.endswith(".xlsx"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo debe ser un Excel (.xlsx)",
        )

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo está vacío",
        )
    if len(file_bytes) > MAX_EXCEL_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El Excel no puede superar 5 MB",
        )

    try:
        return update_items_from_excel(db, file_bytes, current_user)
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

@app.put("/items/by-id/{item_id}")
def update_item_by_id(
    item_id: int,
    item_update: itemDTO.ItemUpdateDTO,
    db: Session = Depends(get_db),
    current_user: Annotated[dict, Depends(get_current_user)] = None,
):
    item = db.query(models.Item).filter(models.Item.id == item_id).first()
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Ítem con ID {item_id} no encontrado"
        )

    if item_update.quantity is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Debe especificar una cantidad"
        )

    if item_update.quantity < 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La cantidad debe ser mayor a cero"
        )

    if item_update.contents and not has_admin_access(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo los administradores pueden cambiar la cantidad de un código",
        )

    from unit_service import add_inner_boxes, link_history_units, normalize_code, rename_unit, set_inner_contents

    try:
        for row in item_update.renames or []:
            unit = (
                db.query(models.ItemUnit)
                .filter(models.ItemUnit.id == row.id, models.ItemUnit.item_id == item.id)
                .first()
            )
            if not unit:
                raise ItemServiceError("La pieza no pertenece a esta subcategoría")
            rename_unit(unit, row.name)
            if row.marca is not None or row.codigo_fabricante is not None or row.extras is not None or getattr(row, "identity_status", None) is not None:
                status = getattr(row, "identity_status", None)
                exigir_identidad(db, item, row.marca, row.codigo_fabricante, status, row.extras)
                guardar_identidad(unit, row.marca, row.codigo_fabricante, row.extras, status)

        if item.inner_quantity:
            if item_update.action == itemDTO.ActionEnum.rest and (item_update.quantity or 0) > 0:
                raise ItemServiceError("Para sacar de una caja usá retirar")
            before_total = int(item.totalAmount or 0)
            contents_added = 0
            added_by_unit = {}
            if item_update.contents:
                contents_added, added_by_unit = set_inner_contents(db, item, item_update.contents)
            pieces = item_update.piece_names or []
            new_units = []
            if pieces:
                new_units = add_inner_boxes(db, item, pieces)
                for unit in new_units:
                    added_by_unit[unit.id] = int(unit.quantity or 0)
            elif (item_update.quantity or 0) > 0 and not item_update.contents:
                raise ItemServiceError(
                    "Agregá una caja con su código, su nombre y cuántos hay adentro"
                )
            if not item_update.renames and not item_update.contents and not pieces:
                raise ItemServiceError("No hay cambios para guardar")
            boxes_added = sum(int(unit.quantity or 0) for unit in new_units)
            expected = contents_added + boxes_added
            added = int(item.totalAmount or 0) - before_total
            if added < expected:
                gap = expected - added
                item.actualAmount = int(item.actualAmount or 0) + gap
                item.totalAmount = int(item.totalAmount or 0) + gap
                added = expected
            if added > 0:
                history = _record_stock_entry(
                    db,
                    item,
                    added,
                    current_user,
                    item_update.stock_entry or "ingreso",
                    item_update.entry_note,
                    item_update.entry_person,
                    commit=False,
                    occurred_at=_occurred_at(getattr(item_update, "occurredAt", None)),
                )
                if history is not None and added_by_unit:
                    units = (
                        db.query(models.ItemUnit)
                        .filter(models.ItemUnit.id.in_(list(added_by_unit.keys())))
                        .all()
                    )
                    link_history_units(db, history.id, units, added_by_unit)
            db.commit()
            db.refresh(item)
            return {
                "id": item.id,
                "actualAmount": item.actualAmount,
                "totalAmount": item.totalAmount,
                "codes": list(getattr(item, "_created_codes", []) or []),
            }

        if item_update.quantity == 0:
            if not item_update.renames:
                raise ItemServiceError("No hay nombres para guardar")
            db.commit()
            db.refresh(item)
            return {
                "id": item.id,
                "actualAmount": item.actualAmount,
                "totalAmount": item.totalAmount,
                "codes": [],
            }

        quantity_change = 0

        if item_update.action == itemDTO.ActionEnum.add:
            quantity_change = item_update.quantity
        elif item_update.action == itemDTO.ActionEnum.rest:
            quantity_change = -item_update.quantity
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Acción no válida"
            )

        codes = item_update.codes
        names_by_code = None
        identity_by_code = {}
        if item.track_units and item_update.action == itemDTO.ActionEnum.add:
            pieces = item_update.piece_names or []
            if len(pieces) != item_update.quantity:
                raise ItemServiceError("Cada pieza nueva necesita un nombre")
            from unit_service import codes_for_prefixes, infer_prefix

            pending = [
                index for index, piece in enumerate(pieces) if not (piece.code or "").strip()
            ]
            generated = codes_for_prefixes(
                db, [pieces[index].prefix or infer_prefix(db, item) for index in pending]
            )
            filled = dict(zip(pending, generated))
            codes = []
            names_by_code = {}
            identity_by_code = {}
            for index, piece in enumerate(pieces):
                code = filled.get(index) or normalize_code(piece.code)
                codes.append(code)
                names_by_code[code] = piece.name
                identity_by_code[code] = piece
                exigir_identidad(
                    db,
                    item,
                    piece.marca,
                    piece.codigo_fabricante,
                    getattr(piece, "identity_status", None),
                    piece.extras,
                )

        updated = adjust_item_stock(
            db,
            item,
            quantity_change,
            codes=codes,
            names_by_code=names_by_code,
            zone_id=item_update.zone_id,
        )
        if names_by_code is not None and identity_by_code:
            for code, piece in identity_by_code.items():
                unit = db.query(models.ItemUnit).filter(models.ItemUnit.code == code).first()
                if not unit:
                    continue
                guardar_identidad(
                    unit,
                    piece.marca,
                    piece.codigo_fabricante,
                    piece.extras,
                    getattr(piece, "identity_status", None),
                )
            db.commit()
        if quantity_change > 0:
            _record_stock_entry(
                db,
                updated,
                quantity_change,
                current_user,
                item_update.stock_entry,
                item_update.entry_note,
                item_update.entry_person,
                occurred_at=_occurred_at(getattr(item_update, "occurredAt", None)),
            )
    except ItemServiceError as e:
        db.rollback()
        raise HTTPException(status_code=e.status_code, detail=e.message)

    return {
        "id": updated.id,
        "actualAmount": updated.actualAmount,
        "totalAmount": updated.totalAmount,
        "codes": list(getattr(updated, "_created_codes", []) or []),
    }

@app.put("/")
def updateItem(
    name: str,
    quantity: int,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    item = (
        db.query(models.Item)
        .filter(models.Item.name == name, models.Item.status == 1)
        .first()
    )
    if not item:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Item not found"
        )
    if quantity < 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Quantity cannot be negative"
        )
    try:
        updated = adjust_item_stock(db, item, quantity)
    except ItemServiceError as e:
        db.rollback()
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return updated


@app.get("/items/{item_id}")
def get_item_details(
    item_id: int,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)]
):

    try:

        item = db.query(models.Item).filter(models.Item.id == item_id).first()

        if not item:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Item con ID {item_id} no encontrado"
            )

        if item.inner_quantity:
            from unit_service import sync_inner_depot
            if sync_inner_depot(db, item):
                db.commit()
                db.refresh(item)

        is_deleted = item.status == 0

        deletion_history = None
        if is_deleted:
            deletion_history = db.query(models.DeletedItem)\
                .filter(models.DeletedItem.item_id == item_id)\
                .order_by(models.DeletedItem.deleted_at.desc())\
                .first()

        item_data = {
            "id": item.id,
            "name": item.name,
            "category": item.category,
            "description": item.description,
            "aliases": item.aliases,
            "totalAmount": item.totalAmount,
            "actualAmount": item.actualAmount,
            "reserved_amount": reserved_item_quantities(db, [item.id]).get(item.id, 0),
            "is_available": item.is_available,
            "shed_id": item.shed_id,
            "zone_id": item.zone_id,
            "status": item.status,
            "image_filename": item.image_filename,
            "has_image": bool(item.image_filename),
            "track_units": bool(item.track_units),
            "inner_quantity": bool(item.inner_quantity),
            "code_prefix": item.code_prefix,
        }
        item_data["is_consumable"] = category_is_consumable(db, item.category)
        item_data["is_repairable"] = category_is_repairable(db, item.category)
        item_data["unit"] = category_units_by_name(db).get(normalize_lookup(item.category), "unidad")
        item_data["missing_amount"] = item_unplaced_amount(db, item)
        item_data["depot_zones"] = places_by_item_ids(db, [item]).get(item.id) or []
        item_data["zone_name"] = location_zone_label(
            item_data["depot_zones"],
            item.zone.name if item.zone else None,
        ) or None

        response_data = {
            "item": item_data,
            "metadata": {
                "is_deleted": is_deleted,
                "deletion_info": {
                    "deletion_reason": deletion_history.deletion_reason if deletion_history else None,
                    "deleted_at": deletion_history.deleted_at if deletion_history else None
                } if is_deleted else None,
                "permissions": {
                    "can_edit": has_admin_access(current_user),
                    "can_delete": has_admin_access(current_user),
                }
            },
            "relations": {
                "observations_count": db.query(func.count(models.Observation.id)).filter(models.Observation.item_id == item.id).scalar() or 0,
                "movements_count": db.query(func.count(models.Movement.id)).filter(models.Movement.item_id == item.id).scalar() or 0,
                "last_movement": db.query(func.max(models.Movement.date)).filter(models.Movement.item_id == item.id).scalar(),
            }
        }

        return response_data

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error obteniendo detalles del item {item_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error interno al obtener detalles del ítem"
        )


class AliasesBody(BaseModel):
    aliases: Optional[str] = ""


class ItemProfileBody(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    aliases: Optional[str] = None


def _item_profile_payload(item: models.Item) -> dict:
    return {
        "name": item.name or "",
        "description": item.description or "",
        "aliases": item.aliases or "",
    }


@app.put("/items/{item_id}/profile")
def update_item_profile_route(
    item_id: int,
    body: ItemProfileBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    from item_service import update_item_profile

    item = db.query(models.Item).filter(models.Item.id == item_id, models.Item.status == 1).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    try:
        update_item_profile(
            db,
            item,
            name=body.name,
            description=body.description,
            aliases=body.aliases,
        )
    except ItemServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)
    db.commit()
    db.refresh(item)
    return _item_profile_payload(item)


@app.put("/items/{item_id}/aliases")
def update_item_aliases(
    item_id: int,
    body: AliasesBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    from item_service import update_item_profile

    item = db.query(models.Item).filter(models.Item.id == item_id, models.Item.status == 1).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    try:
        update_item_profile(db, item, aliases=body.aliases)
    except ItemServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)
    db.commit()
    return {"aliases": item.aliases or ""}


def _piece_place(unit: models.ItemUnit, item: models.Item | None, places) -> str:
    if unit.status == "consumida":
        return "Usada"
    if unit.status == "fuera_de_servicio":
        return "Fuera de servicio"
    if unit.status == "preparada":
        return "Preparado para retirar"
    if unit.status == "en_stock":
        zone = item.zone.name if item and item.zone else None
        return zone or "En depósito"
    names = [row["place"] for row in (places or []) if row.get("place")]
    return " · ".join(names) if names else "En obra"


def _pieces_active(text, broken, without_image, situation, obra, category, shed_id, unlabeled=False, family="", identity_pending_only=False):
    return bool(
        text or broken or without_image or situation or obra or category or shed_id or unlabeled or identity_pending_only
        or (family or "").strip() in ("maquinas", "productos")
    )


def _consumable_category_names(db):
    return [
        row.name
        for row in db.query(models.Category).filter(models.Category.is_consumable.is_(True)).all()
    ]


def _apply_piece_family(query, db, family):
    family = (family or "").strip()
    if family not in ("maquinas", "productos"):
        return query
    names = _consumable_category_names(db)
    if family == "productos":
        return query.filter(models.Item.category.in_(names or ["__ninguna__"]))
    if not names:
        return query
    return query.filter(or_(models.Item.category.is_(None), models.Item.category.notin_(names)))


def _pieces_query(db, broken, without_image, situation, obra, category, shed_id, unlabeled=False, family="", identity_pending_only=False):
    query = (
        db.query(models.ItemUnit, models.Item)
        .join(models.Item, models.Item.id == models.ItemUnit.item_id)
        .outerjoin(models.Zone, models.Item.zone_id == models.Zone.id)
        .options(contains_eager(models.Item.zone))
        .filter(models.Item.status == 1, models.ItemUnit.status != "tirada")
    )
    if situation == "en_deposito":
        query = query.filter(models.ItemUnit.status == "en_stock")
    elif situation == "fuera":
        query = query.filter(models.ItemUnit.status.in_(("retirada", "fuera_de_servicio")))
    elif situation == "en_obra":
        query = query.filter(models.ItemUnit.status == "retirada")
    elif situation == "fuera_de_servicio":
        query = query.filter(models.ItemUnit.status == "fuera_de_servicio")
    elif situation == "usadas":
        query = query.filter(models.ItemUnit.status == "consumida")
    elif situation == "con_stock":
        query = query.filter(models.ItemUnit.status == "en_stock", models.ItemUnit.quantity > 0)
    elif situation == "sin_stock":
        query = query.filter(
            models.ItemUnit.status.notin_(("consumida", "tirada")),
            or_(
                models.ItemUnit.quantity <= 0,
                models.ItemUnit.status != "en_stock",
            ),
        )
    if obra:
        pending_ids = (
            db.query(models.HistoryUnit.unit_id)
            .join(models.History, models.History.id == models.HistoryUnit.history_id)
            .filter(
                models.History.action == models.ActionEnum.retiro,
                models.History.turnback == False,
                models.History.amountNotReturned > 0,
                models.History.place == obra,
                models.History.place != REPAIR_PLACE,
            )
        )
        query = query.filter(models.ItemUnit.id.in_(pending_ids))
    if category:
        query = query.filter(models.Item.category == category)
    if shed_id:
        query = query.filter(models.Item.shed_id == shed_id)
    if broken:
        query = query.filter(models.ItemUnit.is_broken.is_(True))
    if without_image:
        query = query.filter(or_(
            models.ItemUnit.image_filename.is_(None),
            models.ItemUnit.image_filename == "",
        ))
    if unlabeled:
        query = query.filter(models.ItemUnit.labeled.is_(False))
    if identity_pending_only:
        ficha_cats = category_names_que_piden_ficha(db)
        if not ficha_cats:
            query = query.filter(models.Item.id == -1)
        else:
            query = query.filter(
                models.Item.category.in_(ficha_cats),
                or_(
                    models.ItemUnit.identity_status == IDENTITY_SIN_IDENTIFICAR,
                    and_(
                        or_(models.ItemUnit.identity_status.is_(None), models.ItemUnit.identity_status == ""),
                        or_(models.ItemUnit.marca.is_(None), models.ItemUnit.marca == ""),
                    ),
                ),
            )
    return _apply_piece_family(query, db, family)


def _pieces_rows(query, text, limit=None):
    ordered = query.order_by(models.ItemUnit.code.asc())
    if search_tokens(text):
        rows = ordered.all()
        scored = []
        for unit, item in rows:
            parts = [
                unit.code,
                unit.name,
                unit.description,
                item.name,
                item.description,
                item.aliases,
                item.category,
            ]
            if not search_matches(text, *parts):
                continue
            scored.append((search_rank(text, *parts, code=unit.code or ""), unit, item))
        scored.sort(key=lambda row: (-row[0], row[1].code or ""))
        rows = [(unit, item) for _score, unit, item in scored]
        if limit is not None:
            return rows[:limit]
        return rows
    if limit is not None:
        return ordered.limit(limit).all()
    return ordered.all()


_UNIT_ONLY_SITUATIONS = {"fuera_de_servicio", "usadas"}


def _quantity_filters_ok(broken, without_image, unlabeled, situation):
    if broken or without_image or unlabeled:
        return False
    return situation not in _UNIT_ONLY_SITUATIONS


def _pending_history_filter(obra=None):
    filters = [
        models.History.action == models.ActionEnum.retiro,
        models.History.turnback == False,
        models.History.amountNotReturned > 0,
        models.History.place != REPAIR_PLACE,
        (models.History.hideFromHistorial.is_(False)) | (models.History.hideFromHistorial.is_(None)),
    ]
    if obra:
        filters.append(models.History.place == obra)
    return filters


def _pending_item_ids(db, obra=None):
    rows = db.query(models.History.itemId).filter(*_pending_history_filter(obra)).distinct().all()
    return {item_id for (item_id,) in rows if item_id}


def _pending_places_by_item(db, item_ids):
    if not item_ids:
        return {}
    rows = (
        db.query(models.History.itemId, models.History.place)
        .filter(
            models.History.itemId.in_(item_ids),
            *_pending_history_filter(),
            models.History.place.isnot(None),
            models.History.place != "",
        )
        .distinct()
        .all()
    )
    grouped = {}
    for item_id, place in rows:
        if not place:
            continue
        grouped.setdefault(item_id, [])
        if place not in grouped[item_id]:
            grouped[item_id].append(place)
    return grouped


def _quantity_item_place(item, pending_places):
    names = [name for name in (pending_places or []) if name]
    if int(item.actualAmount or 0) > 0:
        zone = item.zone.name if item.zone else None
        depot = zone or "En depósito"
        if names:
            return f"{depot} · " + " · ".join(names)
        return depot
    if names:
        return " · ".join(names)
    return "Sin stock"


def _quantity_item_rows(db, text, situation, obra, category, shed_id, broken, without_image, unlabeled):
    if not _quantity_filters_ok(broken, without_image, unlabeled, situation):
        return []
    query = (
        db.query(models.Item)
        .outerjoin(models.Zone, models.Item.zone_id == models.Zone.id)
        .options(contains_eager(models.Item.zone))
        .filter(models.Item.status == 1, models.Item.track_units.is_(False))
    )
    if category:
        query = query.filter(models.Item.category == category)
    if shed_id:
        query = query.filter(models.Item.shed_id == shed_id)
    pending_ids = None
    if situation in ("fuera", "en_obra") or obra:
        pending_ids = _pending_item_ids(db, obra or None)
        query = query.filter(models.Item.id.in_(pending_ids or [-1]))
    if situation == "en_deposito":
        query = query.filter(models.Item.actualAmount > 0)
    elif situation == "con_stock":
        query = query.filter(models.Item.actualAmount > 0)
    elif situation == "sin_stock":
        query = query.filter((models.Item.actualAmount.is_(None)) | (models.Item.actualAmount <= 0))
    items = query.order_by(models.Item.name.asc()).all()
    scored = []
    for item in items:
        parts = [item.name, item.description, item.aliases, item.category]
        if search_tokens(text) and not search_matches(text, *parts):
            continue
        rank = search_rank(text, *parts) if search_tokens(text) else 0
        scored.append((rank, item))
    scored.sort(key=lambda row: (-row[0], (row[1].name or "").lower()))
    return [item for _rank, item in scored]


def _serialize_piece_unit(unit, item, places, photo_count, reserved=0, repairable_keys=None, db=None):
    inside = int(unit.quantity or 0) if item.inner_quantity else 1
    held = int(reserved or 0)
    repairable = normalize_lookup(item.category or "") in (repairable_keys or set())
    return {
        "kind": "unit",
        "id": unit.id,
        "code": unit.code,
        "name": unit.name or "",
        "status": unit.status,
        "place": _piece_place(unit, item, places),
        "quantity": inside,
        "reserved": held,
        "available": max(0, inside - held) if item.inner_quantity else (0 if unit.status != "en_stock" else 1),
        "is_broken": bool(unit.is_broken),
        "labeled": bool(unit.labeled),
        "identity_status": unit.identity_status or "",
        "identity_pending": identity_pending(unit, db=db, category=item.category),
        "marca": unit.marca or "",
        "codigo_fabricante": unit.codigo_fabricante or "",
        "has_image": bool(unit.image_filename),
        "photo_count": photo_count,
        "image_filename": unit.image_filename,
        "item_id": item.id,
        "item_name": item.name,
        "category": item.category,
        "is_repairable": repairable,
        "is_consumable": category_is_consumable(db, item.category) if db is not None else False,
    }


def _serialize_piece_item(item, pending_places, reserved=0):
    depot = int(item.actualAmount or 0)
    held = int(reserved or 0)
    return {
        "kind": "item",
        "id": None,
        "code": None,
        "name": item.name or "",
        "status": "quantity",
        "place": _quantity_item_place(item, pending_places),
        "quantity": depot,
        "reserved": held,
        "available": max(0, depot - held),
        "is_broken": False,
        "labeled": True,
        "has_image": bool(item.image_filename),
        "photo_count": 1 if item.image_filename else 0,
        "image_filename": item.image_filename,
        "item_id": item.id,
        "item_name": item.name,
        "category": item.category,
    }


def _combined_piece_entries(db, text, broken, without_image, unlabeled, situation, obra, category, shed_id, family="", identity_pending_only=False):
    query = _pieces_query(db, broken, without_image, situation, obra, category, shed_id, unlabeled, family, identity_pending_only)
    unit_rows = _pieces_rows(query, text)
    coded_only = (family or "").strip() in ("maquinas", "productos") or identity_pending_only
    quantity_items = [] if coded_only else _quantity_item_rows(
        db, text, situation, obra, category, shed_id, broken, without_image, unlabeled
    )
    entries = []
    for unit, item in unit_rows:
        parts = [unit.code, unit.name, unit.description, item.name, item.description, item.aliases, item.category]
        rank = search_rank(text, *parts, code=unit.code or "") if search_tokens(text) else 0
        entries.append(("unit", rank, (unit.code or unit.name or "").lower(), unit, item))
    for item in quantity_items:
        parts = [item.name, item.description, item.aliases, item.category]
        rank = search_rank(text, *parts) if search_tokens(text) else 0
        entries.append(("item", rank, (item.name or "").lower(), None, item))
    entries.sort(key=lambda row: (-row[1], row[2]))
    return entries


@app.get("/units")
def list_pieces(
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    q: str = "",
    broken: bool = False,
    without_image: bool = False,
    unlabeled: bool = False,
    identity_pending: bool = False,
    situation: str = "",
    obra: str = "",
    category: str = "",
    shed_id: Optional[int] = None,
    family: str = "",
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    limit: int = Query(20, ge=1, le=500),
):
    text = (q or "").strip()
    situation = (situation or "").strip()
    obra = (obra or "").strip()
    category = (category or "").strip()
    family = (family or "").strip()
    entries = _combined_piece_entries(
        db, text, broken, without_image, unlabeled, situation, obra, category, shed_id, family, identity_pending
    )
    size = min(page_size or limit, 100)
    total_records = len(entries)
    start = (page - 1) * size
    page_entries = entries[start:start + size]
    unit_rows = [(unit, item) for kind, _rank, _key, unit, item in page_entries if kind == "unit"]
    away_ids = [
        unit.id
        for unit, _item in unit_rows
        if unit.status not in ("consumida", "fuera_de_servicio", "en_stock")
    ]
    places_by_unit = pending_places_by_unit(db, away_ids)
    counts = photo_counts(db, [unit.id for unit, _item in unit_rows])
    quantity_ids = [item.id for kind, _rank, _key, _unit, item in page_entries if kind == "item"]
    places_by_item = _pending_places_by_item(db, quantity_ids)
    reserved_units = reserved_unit_quantities(db, [unit.id for unit, _item in unit_rows])
    reserved_items = reserved_item_quantities(db, quantity_ids)
    repairable_keys = {
        normalize_lookup(name)
        for (name,) in db.query(models.Category.name).filter(
            models.Category.is_repairable == True,
            models.Category.is_consumable == False,
        ).all()
    }
    data = []
    for kind, _rank, _key, unit, item in page_entries:
        if kind == "item":
            data.append(_serialize_piece_item(item, places_by_item.get(item.id), reserved_items.get(item.id, 0)))
            continue
        data.append(_serialize_piece_unit(
            unit,
            item,
            places_by_unit.get(unit.id),
            counts.get(unit.id, 1 if unit.image_filename else 0),
            reserved_units.get(unit.id, 0),
            repairable_keys,
            db=db,
        ))
    total_pages = ceil(total_records / size) if size else 0
    return {
        "data": data,
        "pagination": {
            "total_records": total_records,
            "total_pages": total_pages,
            "current_page": page,
            "page_size": size,
            "has_next": page < total_pages,
            "has_previous": page > 1,
        },
    }


def _pieces_export(rows, places_by_unit) -> BytesIO:
    wb = Workbook()
    sheet = wb.active
    sheet.title = "Piezas"
    headers = [
        "Código",
        "Nombre",
        "Subcategoría",
        "Estado",
        "Dónde está",
        "Cantidad",
        "Qué le pasó",
        "Diagnóstico",
        "En reparación",
        "Etiquetada",
    ]
    labels = {
        "en_stock": "En depósito",
        "retirada": "En obra",
        "consumida": "Usada",
        "fuera_de_servicio": "Fuera de servicio",
    }
    header_fill = PatternFill("solid", fgColor="228BE6")
    header_font = Font(bold=True, color="FFFFFF")
    for col, header in enumerate(headers, start=1):
        cell = sheet.cell(1, col, header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center")
    for row_index, entry in enumerate(rows, start=2):
        kind, unit, item, places = entry
        if kind == "item":
            values = [
                "",
                item.name or "",
                item.name or "",
                "Por cantidad",
                _quantity_item_place(item, places),
                int(item.actualAmount or 0),
                "",
                "",
                "No",
                "No",
            ]
        else:
            unit_places = places or []
            if item.inner_quantity:
                quantity = int(unit.quantity or 0)
                if quantity <= 0:
                    quantity = sum(int(place.get("quantity") or 0) for place in unit_places)
            else:
                quantity = 1
            values = [
                unit.code or "",
                unit.name or "",
                item.name or "",
                labels.get(unit.status, unit.status or ""),
                _piece_place(unit, item, unit_places),
                quantity,
                unit.damage_note or "",
                unit.repair_note or "",
                "Sí" if unit.status == "fuera_de_servicio" else "No",
                "Sí" if unit.labeled else "No",
            ]
        for col, value in enumerate(values, start=1):
            sheet.cell(row_index, col, value)
    widths = [22, 36, 36, 22, 32, 12, 40, 40, 16, 14]
    for index, width in enumerate(widths, start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    buffer = BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer


class CatalogBody(BaseModel):
    ids: list[int]


def _catalog_place(unit, item, places) -> str:
    place = _piece_place(unit, item, places)
    if unit.status != "en_stock":
        return place
    shed = item.shed.name if item and item.shed else ""
    if shed and place and place != shed:
        return f"{shed} · {place}"
    return shed or place or "En depósito"


def _catalog_pdf(entries) -> BytesIO:
    buffer = BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=A4)
    width, height = A4
    left = 1.4 * cm
    right = width - 1.4 * cm
    text_x = left + 5.2 * cm
    text_w = right - text_x
    photo = 4.6 * cm
    when = datetime.now(pytz.timezone("America/Argentina/Buenos_Aires")).strftime("%d/%m/%Y")

    def clip_width(text, font, size):
        raw = " ".join(str(text or "").split())
        if not raw or pdf.stringWidth(raw, font, size) <= text_w:
            return raw
        trimmed = raw
        while trimmed and pdf.stringWidth(trimmed + "…", font, size) > text_w:
            trimmed = trimmed[:-1]
        return (trimmed + "…") if trimmed else ""

    def wrap(text, font, size, limit):
        raw = " ".join(str(text or "").split())
        if not raw:
            return []
        lines = []
        current = ""
        for word in raw.split(" "):
            trial = word if not current else f"{current} {word}"
            if pdf.stringWidth(trial, font, size) <= text_w:
                current = trial
            else:
                if current:
                    lines.append(current)
                current = word
            if len(lines) >= limit:
                break
        if current and len(lines) < limit:
            lines.append(current)
        if len(lines) == limit and (current or len(raw) > sum(len(line) for line in lines)):
            lines[-1] = clip_width(lines[-1], font, size)
        return lines

    def header():
        y = height - 1.5 * cm
        pdf.setFillColorRGB(0, 0, 0)
        pdf.setFont("Helvetica-Bold", 16)
        pdf.drawString(left, y, "PIEZAS")
        pdf.setFont("Helvetica", 10)
        pdf.drawRightString(right, y, f"{when} · {len(entries)}")
        return y - 0.9 * cm

    y = header()
    for unit, item, places in entries:
        lines = []
        name = (unit.name or "").strip() or (item.name or "")
        lines.append(("Helvetica-Bold", 12, unit.code or "—"))
        if name and name != (unit.code or ""):
            lines.append(("Helvetica", 11, clip_width(name, "Helvetica", 11)))
        description = (unit.description or "").strip()
        for line in wrap(description, "Helvetica", 9, 3):
            lines.append(("Helvetica", 9, line))
        place = _catalog_place(unit, item, places)
        lines.append(("Helvetica", 9, clip_width(place, "Helvetica", 9)))
        if unit.is_broken:
            lines.append(("Helvetica-Bold", 9, "Rota"))
            for line in wrap(unit.damage_note or "", "Helvetica", 9, 2):
                lines.append(("Helvetica", 9, line))
        text_h = 0.42 * cm * max(len(lines), 1)
        block_h = max(photo, text_h) + 0.45 * cm
        if y - block_h < 1.4 * cm:
            pdf.showPage()
            y = header()
        image_path = stored_image_path(unit.image_filename) if unit.image_filename else None
        if image_path and image_path.is_file():
            try:
                pdf.drawImage(
                    str(image_path),
                    left,
                    y - photo,
                    width=photo,
                    height=photo,
                    preserveAspectRatio=True,
                    anchor="c",
                    mask="auto",
                )
            except Exception:
                pass
        cursor = y - 0.35 * cm
        for font, size, text in lines:
            if text == "Rota":
                pdf.setFillColorRGB(0.7, 0.1, 0.1)
            else:
                pdf.setFillColorRGB(0, 0, 0)
            pdf.setFont(font, size)
            pdf.drawString(text_x, cursor, clip_width(text, font, size))
            cursor -= 0.42 * cm
        y -= block_h
    pdf.save()
    buffer.seek(0)
    return buffer


@app.post("/units/catalog")
def catalog_pieces(
    body: CatalogBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    wanted = []
    seen = set()
    for raw in body.ids or []:
        try:
            unit_id = int(raw)
        except (TypeError, ValueError):
            continue
        if unit_id in seen:
            continue
        seen.add(unit_id)
        wanted.append(unit_id)
    if not wanted:
        raise HTTPException(status_code=400, detail="Elegí al menos una pieza")
    if len(wanted) > 200:
        raise HTTPException(status_code=400, detail="Se pueden compartir hasta 200 piezas por vez")
    rows = (
        db.query(models.ItemUnit, models.Item)
        .join(models.Item, models.Item.id == models.ItemUnit.item_id)
        .outerjoin(models.Zone, models.Item.zone_id == models.Zone.id)
        .options(contains_eager(models.Item.zone))
        .filter(
            models.ItemUnit.id.in_(wanted),
            models.Item.status == 1,
            models.ItemUnit.status != "tirada",
        )
        .all()
    )
    by_id = {unit.id: (unit, item) for unit, item in rows}
    ordered = [by_id[unit_id] for unit_id in wanted if unit_id in by_id]
    if not ordered:
        raise HTTPException(status_code=400, detail="No hay piezas para compartir")
    away_ids = [
        unit.id
        for unit, _item in ordered
        if unit.status not in ("consumida", "fuera_de_servicio", "en_stock")
    ]
    places_by_unit = pending_places_by_unit(db, away_ids)
    entries = [(unit, item, places_by_unit.get(unit.id)) for unit, item in ordered]
    buffer = _catalog_pdf(entries)
    return StreamingResponse(
        buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="piezas.pdf"'},
    )


@app.get("/units/places")
def piece_places(
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    names = {
        obra.name
        for obra in db.query(models.Obra).filter(
            models.Obra.active == True,
            models.Obra.stage != "finalizada",
        ).all()
        if obra.name
    }
    pending = (
        db.query(models.History.place)
        .filter(
            models.History.action == models.ActionEnum.retiro,
            models.History.turnback == False,
            models.History.amountNotReturned > 0,
            models.History.place.isnot(None),
            models.History.place != "",
            models.History.place != REPAIR_PLACE,
        )
        .distinct()
        .all()
    )
    for (place,) in pending:
        if place and " → " not in place:
            names.add(place)
    return {"data": [{"name": name} for name in sorted(names, key=lambda value: value.lower())]}


@app.get("/units/export")
def export_pieces(
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    q: str = "",
    broken: bool = False,
    without_image: bool = False,
    unlabeled: bool = False,
    identity_pending: bool = False,
    situation: str = "",
    obra: str = "",
    category: str = "",
    shed_id: Optional[int] = None,
    family: str = "",
):
    text = (q or "").strip()
    situation = (situation or "").strip()
    obra = (obra or "").strip()
    category = (category or "").strip()
    family = (family or "").strip()
    if not _pieces_active(text, broken, without_image, situation, obra, category, shed_id, unlabeled, family, identity_pending):
        raise HTTPException(status_code=400, detail="Elegí un filtro o un texto para exportar")
    entries = _combined_piece_entries(
        db, text, broken, without_image, unlabeled, situation, obra, category, shed_id, family, identity_pending
    )
    unit_rows = [(unit, item) for kind, _rank, _key, unit, item in entries if kind == "unit"]
    away_ids = [
        unit.id
        for unit, _item in unit_rows
        if unit.status not in ("consumida", "fuera_de_servicio", "en_stock")
    ]
    places_by_unit = pending_places_by_unit(db, away_ids)
    quantity_ids = [item.id for kind, _rank, _key, _unit, item in entries if kind == "item"]
    places_by_item = _pending_places_by_item(db, quantity_ids)
    export_rows = []
    for kind, _rank, _key, unit, item in entries:
        if kind == "item":
            export_rows.append(("item", None, item, places_by_item.get(item.id)))
        else:
            export_rows.append(("unit", unit, item, places_by_unit.get(unit.id)))
    buffer = _pieces_export(export_rows, places_by_unit)
    return StreamingResponse(
        buffer,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="piezas.xlsx"'},
    )


@app.get("/units/suggest-prefix")
def suggest_unit_prefix(
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    name: str = Query(..., min_length=1),
):
    try:
        prefix = suggest_prefix(db, name)
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return {"prefix": prefix}


@app.get("/units/next-codes")
def next_unit_codes(
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    count: int = Query(1, ge=1, le=500),
    prefix: str = Query("K"),
):
    try:
        codes = peek_codes(db, count, prefix)
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return {"codes": codes}


@app.get("/units/by-code/{code}")
def get_unit_by_code(
    code: str,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    try:
        unit = find_unit_by_code(db, code)
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    if not unit:
        raise HTTPException(status_code=404, detail="No hay una pieza con ese código")

    item = db.query(models.Item).filter(models.Item.id == unit.item_id).first()
    history = last_unit_movement(db, unit)
    status_label = {
        "en_stock": "En depósito",
        "retirada": "En obra",
        "consumida": "Usada",
        "fuera_de_servicio": "Fuera de servicio",
    }.get(unit.status, unit.status)
    return {
        "id": unit.id,
        "code": unit.code,
        "name": unit.name,
        "is_broken": bool(unit.is_broken),
        "labeled": bool(unit.labeled),
        "damage_note": unit.damage_note,
        "repair_note": unit.repair_note,
        "status": unit.status,
        "status_label": status_label,
        "created_at": unit.created_at.isoformat() if unit.created_at else None,
        "consumed_at": unit.consumed_at.isoformat() if unit.consumed_at else None,
        "item_id": item.id if item else unit.item_id,
        "item_name": item.name if item else None,
        "category": item.category if item else None,
        "shed_id": item.shed_id if item else None,
        "zone_id": item.zone_id if item else None,
        "zone_name": item.zone.name if item and item.zone else None,
        "last_action": history.action.value if history and history.action else None,
        "last_place": history.place if history else None,
        "last_person": history.personWhoTook if history else None,
        "last_date": history.date.isoformat() if history and history.date else None,
    }


@app.get("/items/{item_id}/units")
def list_item_units(
    item_id: int,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    status_filter: Optional[str] = Query(None, alias="status"),
):
    item = db.query(models.Item).filter(models.Item.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    query = db.query(models.ItemUnit).filter(
        models.ItemUnit.item_id == item_id,
        models.ItemUnit.status != "tirada",
    )
    if status_filter and status_filter != "all":
        query = query.filter(models.ItemUnit.status == status_filter)
    elif not status_filter:
        query = query.filter(models.ItemUnit.status == "en_stock")
    units = query.order_by(models.ItemUnit.code.asc()).all()
    unit_ids = [unit.id for unit in units]
    places_by_unit = pending_places_by_unit(db, unit_ids)
    history_by_unit = histories_by_unit(db, unit_ids)
    depot_by_unit = depot_zones_by_unit(db, unit_ids)
    breaks = breaks_by_unit(db, unit_ids)
    labels = {
        "en_stock": "En depósito",
        "retirada": "En obra",
        "consumida": "Usada",
        "fuera_de_servicio": "Fuera de servicio",
        "preparada": "Preparado para retirar",
    }
    counts = photo_counts(db, unit_ids)
    reserved_by_unit = reserved_unit_quantities(db, unit_ids)
    break_hints = repuestos.hints_by_unit(db, units)
    payload = []
    for unit in units:
        places = places_by_unit.get(unit.id, [])
        held = int(reserved_by_unit.get(unit.id, 0) or 0)
        inside = int(unit.quantity or 0)
        payload.append({
            "id": unit.id,
            "code": unit.code,
            "status": unit.status,
            "status_label": labels.get(unit.status, unit.status),
            "quantity": inside,
            "reserved": held,
            "available": max(0, inside - held),
            "out_quantity": sum(row["quantity"] for row in places) if item.inner_quantity else 0,
            "out_places": places,
            "name": unit.name,
            "description": unit.description,
            "is_broken": bool(unit.is_broken),
            "labeled": bool(unit.labeled),
            "damage_note": unit.damage_note,
            "repair_note": unit.repair_note,
            "has_image": bool(unit.image_filename),
            "photo_count": counts.get(unit.id, 1 if unit.image_filename else 0),
            "image_filename": unit.image_filename,
            "created_at": unit.created_at.isoformat() if unit.created_at else None,
            "consumed_at": unit.consumed_at.isoformat() if unit.consumed_at else None,
            "history": history_by_unit.get(unit.id, []),
            "depot_zones": depot_by_unit.get(unit.id, []),
            "breaks": breaks.get(unit.id, []),
            "modelo": break_hints.get(unit.id, {}).get("modelo", unit.modelo or ""),
            "marca": unit.marca or "",
            "codigo_fabricante": unit.codigo_fabricante or "",
            "identity_status": unit.identity_status or "",
            "identity_pending": identity_pending(unit, db=db, category=item.category),
            "datos_extra": leer_extras(unit.datos_extra),
            "needs": break_hints.get(unit.id, {}).get("needs", []),
            "spare_hints": break_hints.get(unit.id, {}).get("spare_hints", []),
        })
    return {
        "track_units": bool(item.track_units),
        "inner_quantity": bool(item.inner_quantity),
        "is_consumable": category_is_consumable(db, item.category),
        "is_repairable": category_is_repairable(db, item.category),
        "unit": category_units_by_name(db).get(normalize_lookup(item.category), "unidad"),
        "missing_amount": item_unplaced_amount(db, item),
        "units": payload,
    }


class ExtraDatoBody(BaseModel):
    etiqueta: str = ""
    valor: str = ""


class PieceCreateBody(BaseModel):
    code: Optional[str] = None
    prefix: Optional[str] = None
    name: str
    description: Optional[str] = None
    observation: Optional[str] = None
    is_broken: bool = False
    damage_note: Optional[str] = None
    repair_note: Optional[str] = None
    quantity: Optional[int] = None
    marca: Optional[str] = None
    codigo_fabricante: Optional[str] = None
    identity_status: Optional[str] = None
    extras: list[ExtraDatoBody] = []


class MoveSubcategoryBody(BaseModel):
    target_item_id: int
    code: Optional[str] = None


class ZonePlaceBody(BaseModel):
    zone_id: int
    quantity: int


class UnitZonesBody(BaseModel):
    places: list[ZonePlaceBody]


class SalvageBody(BaseModel):
    name: str = ""
    part_number: Optional[str] = None
    quantity: Optional[int] = 1
    modelos: list[str] = []
    observation: Optional[str] = None
    place: Optional[str] = None


class TransformPieceBody(BaseModel):
    name: str = ""


class TransformBody(BaseModel):
    name: str = ""
    pieces: list[TransformPieceBody] = []
    discard: bool = False
    reason: str = ""


class DiscardBody(BaseModel):
    person: str
    authorized_by: str
    reason: str = ""
    modelo: Optional[str] = None
    repuestos: list[SalvageBody] = []


class NeedBody(BaseModel):
    name: str = ""
    part_number: Optional[str] = None


class PieceUpdateBody(BaseModel):
    name: str
    description: Optional[str] = None
    is_broken: bool = False
    damage_note: Optional[str] = None
    repair_note: Optional[str] = None
    fix_note: Optional[str] = None
    modelo: Optional[str] = None
    needs: list[NeedBody] = []
    marca: Optional[str] = None
    codigo_fabricante: Optional[str] = None
    identity_status: Optional[str] = None
    extras: Optional[list[ExtraDatoBody]] = None


def _piece_response(unit, db=None, category=None) -> dict:
    return {
        "id": unit.id,
        "code": unit.code,
        "name": unit.name,
        "description": unit.description,
        "is_broken": bool(unit.is_broken),
        "labeled": bool(unit.labeled),
        "damage_note": unit.damage_note,
        "repair_note": unit.repair_note,
        "quantity": int(unit.quantity or 0),
        "item_id": unit.item_id,
        "marca": unit.marca or "",
        "codigo_fabricante": unit.codigo_fabricante or "",
        "identity_status": unit.identity_status or "",
        "identity_pending": identity_pending(unit, db=db, category=category),
        "datos_extra": leer_extras(unit.datos_extra),
    }


@app.post("/items/{item_id}/pieces")
def create_piece(
    item_id: int,
    body: PieceCreateBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    item = db.query(models.Item).filter(models.Item.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    if not item.track_units:
        raise HTTPException(status_code=400, detail="Esta subcategoría no identifica piezas")
    try:
        exigir_identidad(db, item, body.marca, body.codigo_fabricante, body.identity_status, body.extras)
        code = (body.code or "").strip()
        if not code:
            from unit_service import codes_for_prefixes, infer_prefix

            code = codes_for_prefixes(db, [body.prefix or infer_prefix(db, item)])[0]
        units = create_units_for_item(db, item, 1, codes=[code])
        unit = units[0]
        apply_piece_profile(unit, body.name, body.is_broken, body.damage_note, body.repair_note, body.description)
        guardar_identidad(unit, body.marca, body.codigo_fabricante, body.extras, body.identity_status)
        sync_breakage(db, unit, False)
        content = 1
        if item.inner_quantity:
            if body.quantity is None or body.quantity < 1:
                raise ItemServiceError("Indicá cuántos hay adentro")
            content = int(body.quantity)
            unit.quantity = content
        item.actualAmount = (item.actualAmount or 0) + content
        item.totalAmount = (item.totalAmount or 0) + content
        add_unit_observation(db, item.id, unit.id, body.observation, current_user)
        db.commit()
        db.refresh(unit)
    except ItemServiceError as e:
        db.rollback()
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return _piece_response(unit, db=db, category=item.category)


@app.post("/items/{item_id}/units/{unit_id}/subcategory")
def move_piece_subcategory(
    item_id: int,
    unit_id: int,
    body: MoveSubcategoryBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    source = db.query(models.Item).filter(models.Item.id == item_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Item not found")
    unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == unit_id).first()
    if not unit or unit.item_id != source.id:
        raise HTTPException(status_code=404, detail="Pieza no encontrada")
    target = db.query(models.Item).filter(models.Item.id == body.target_item_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="La subcategoría destino no existe")
    try:
        reassign_unit_subcategory(db, source, unit, target, body.code)
        db.commit()
        db.refresh(unit)
    except ItemServiceError as e:
        db.rollback()
        raise HTTPException(status_code=e.status_code, detail=e.message)
    remaining = db.query(models.ItemUnit).filter(models.ItemUnit.item_id == source.id).count()
    return {
        "unit": _piece_response(unit, db=db, category=target.category),
        "target_name": target.name,
        "source_empty": remaining == 0,
    }


@app.post("/units/{unit_id}/discard")
def discard_piece(
    unit_id: int,
    body: DiscardBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == unit_id).first()
    if not unit:
        raise HTTPException(status_code=404, detail="Pieza no encontrada")
    item = db.query(models.Item).filter(models.Item.id == unit.item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    try:
        discard_unit(
            db,
            item,
            unit,
            body.person,
            body.authorized_by,
            current_user["user_id"],
            get_user_name_by_id(db, current_user["user_id"]),
            reason=body.reason,
            model=body.modelo or "",
            salvaged=[row.model_dump() for row in body.repuestos],
        )
        db.commit()
        db.refresh(unit)
    except ItemServiceError as e:
        db.rollback()
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return {"code": unit.code}


@app.post("/units/{unit_id}/transform")
def transform_piece(
    unit_id: int,
    body: TransformBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == unit_id).first()
    if not unit:
        raise HTTPException(status_code=404, detail="Pieza no encontrada")
    item = db.query(models.Item).filter(models.Item.id == unit.item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    try:
        result = transform_unit(
            db,
            item,
            unit,
            body.name,
            [row.name for row in body.pieces],
            body.discard,
            body.reason,
            current_user["user_id"],
            get_user_name_by_id(db, current_user["user_id"]),
        )
        db.commit()
    except ItemServiceError as e:
        db.rollback()
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return result


@app.put("/units/{unit_id}/zones")
def update_piece_zones(
    unit_id: int,
    body: UnitZonesBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == unit_id).first()
    if not unit:
        raise HTTPException(status_code=404, detail="Pieza no encontrada")
    item = db.query(models.Item).filter(models.Item.id == unit.item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    try:
        places = set_unit_depot_zones(db, item, unit, body.places)
        db.commit()
    except ItemServiceError as e:
        db.rollback()
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return {"depot_zones": places}


class LabeledBody(BaseModel):
    labeled: bool


@app.put("/units/{unit_id}/labeled")
def set_unit_labeled(
    unit_id: int,
    body: LabeledBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == unit_id).first()
    if not unit:
        raise HTTPException(status_code=404, detail="Pieza no encontrada")
    unit.labeled = bool(body.labeled)
    db.commit()
    return {"id": unit.id, "labeled": bool(unit.labeled)}


@app.put("/units/{unit_id}")
def update_piece(
    unit_id: int,
    body: PieceUpdateBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == unit_id).first()
    if not unit:
        raise HTTPException(status_code=404, detail="Pieza no encontrada")
    try:
        was_broken = bool(unit.is_broken)
        previous_damage = unit.damage_note
        previous_repair = unit.repair_note
        apply_piece_profile(unit, body.name, body.is_broken, body.damage_note, body.repair_note, body.description)
        if body.modelo is not None:
            unit.modelo = (body.modelo or "").strip() or None
        if body.marca is not None or body.codigo_fabricante is not None or body.extras is not None or body.identity_status is not None:
            item = db.query(models.Item).filter(models.Item.id == unit.item_id).first()
            next_marca = body.marca if body.marca is not None else unit.marca
            next_codigo = body.codigo_fabricante if body.codigo_fabricante is not None else unit.codigo_fabricante
            next_extras = body.extras if body.extras is not None else leer_extras(unit.datos_extra)
            next_status = body.identity_status if body.identity_status is not None else unit.identity_status
            if item:
                exigir_identidad(db, item, next_marca, next_codigo, next_status, next_extras)
            guardar_identidad(unit, next_marca, next_codigo, next_extras, next_status)
        if body.is_broken:
            needs = repuestos.replace_needs(db, unit, [row.model_dump() for row in body.needs])
        else:
            repuestos.clear_needs(db, unit)
            needs = []
        sync_breakage(db, unit, was_broken, previous_damage, previous_repair, body.fix_note)
        hints = []
        if unit.is_broken:
            hints = repuestos.hints_for_needs(repuestos._load_disponibles(db), unit.modelo or "", needs)
        need_payload = [{"name": row.name, "part_number": row.part_number or ""} for row in needs]
        saved_model = unit.modelo or ""
        db.commit()
        db.refresh(unit)
    except ItemServiceError as e:
        db.rollback()
        raise HTTPException(status_code=e.status_code, detail=e.message)
    item_for_pending = db.query(models.Item).filter(models.Item.id == unit.item_id).first()
    payload = _piece_response(
        unit,
        db=db,
        category=item_for_pending.category if item_for_pending else None,
    )
    payload["modelo"] = saved_model
    payload["needs"] = need_payload
    payload["spare_hints"] = hints
    return payload


class IdentifyUnitsBody(BaseModel):
    prefix: str


class CountingBody(BaseModel):
    mode: str
    prefix: Optional[str] = None


def _counting_payload(item, units) -> dict:
    return {
        "id": item.id,
        "name": item.name,
        "track_units": bool(item.track_units),
        "inner_quantity": bool(item.inner_quantity),
        "code_prefix": item.code_prefix,
        "actualAmount": item.actualAmount,
        "totalAmount": item.totalAmount,
        "codes": [unit.code for unit in units],
    }


@app.put("/items/{item_id}/counting")
def update_item_counting(
    item_id: int,
    body: CountingBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    if not has_admin_access(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo los administradores pueden cambiar cómo se cuenta",
        )
    item = db.query(models.Item).filter(models.Item.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    try:
        units = change_item_counting(db, item, body.mode, body.prefix)
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return _counting_payload(item, units)


@app.post("/items/{item_id}/identify")
def identify_item_units(
    item_id: int,
    body: IdentifyUnitsBody,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    item = db.query(models.Item).filter(models.Item.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    try:
        units = identify_current_stock(db, item, body.prefix)
    except ItemServiceError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    return {"codes": [unit.code for unit in units], "track_units": True}


@app.delete("/")
def delete_product(
    item_delete: DeleteItemDTO,
    db: item_dependency,
    current_user: Annotated[dict, Depends(get_current_user)]
):
    item = db.query(models.Item).filter(models.Item.id == item_delete.item_id).first()
    item_name = item.name if item else "desconocido"

    if not has_admin_access(current_user):
        fake_dto = ResponseFakeDeleteDTO(
            item_id=item_delete.item_id,
            description=item_delete.description,
            date=item_delete.date,
            username=current_user["username"]
        )
        enviar_mail_fallo_borrado(fake_dto, item_name)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No tenés permisos para borrar este ítem."
        )

    if not item:
        raise HTTPException(status_code=404, detail="Item no encontrado")

    can_delete = item.actualAmount == item.totalAmount
    if not can_delete:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Estas queriendo eliminar un producto cuando en este momento hay parte de ese producto en una obra."
        )

    # Registrar el borrado
    deleted_item = models.DeletedItem(
        item_id=item.id,
        name=item.name,
        description=item.description,
        category=item.category,
        status=item.status,
        deletion_reason=item_delete.description,
        deleted_at=now(),
        # original_id=item.id
    )
    db.add(deleted_item)

    # Eliminar todas las observaciones asociadas al item
    db.query(models.Observation).filter(
        models.Observation.item_id == item.id
    ).delete()

    delete_stored_image(item)

    # Marcar el item como borrado y cambiar su nombre
    item.status = 0
    item.name = f"{item.name}__DELETED_{datetime.utcnow().strftime('%Y%m%d%H%M%S')}"

    db.commit()

    return {"message": f"Item {item_delete.item_id} borrado exitosamente"}


@app.get("/deleted-items", response_model=dict)
def get_deleted_items(
    name: Optional[str] = Query(None),
    category: Optional[str] = Query(None),
    from_date: Optional[datetime] = Query(None, alias="from"),
    to_date: Optional[datetime] = Query(None, alias="to"),
    page: int = Query(1, ge=1),
    page_size: int = Query(DEFAULT_PAGE_SIZE, le=MAX_PAGE_SIZE),
    db: Session = Depends(get_db),
    current_user: Annotated[dict, Depends(get_current_user)] = None,
):
    if not has_admin_access(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo los administradores pueden ver ítems eliminados",
        )
    try:
        query = db.query(models.DeletedItem)

        if name:
            query = query.filter(models.DeletedItem.name.ilike(f"%{name}%"))

        if category:
            query = query.filter(models.DeletedItem.category.ilike(f"%{category}%"))

        if from_date:
            query = query.filter(models.DeletedItem.deleted_at >= from_date)

        if to_date:
            query = query.filter(models.DeletedItem.deleted_at <= to_date)

        total_records = query.count()
        total_pages = ceil(total_records / page_size)

        deleted_items = (
            query.order_by(models.DeletedItem.deleted_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
            .all()
        )

        items_data = [
            {
                "id": item.id,
                "item_id": item.item_id,
                "name": item.name,
                "category": item.category,
                "description": item.description,
                "deletion_reason": item.deletion_reason,
                "deleted_at": item.deleted_at
            }
            for item in deleted_items
        ]

        return {
            "data": items_data,  # Ahora tiene la misma estructura que antes
            "pagination": {
                "total_records": total_records,
                "total_pages": total_pages,
                "current_page": page,
                "page_size": page_size,
                "has_next": page < total_pages,
                "has_previous": page > 1,
            },
        }

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Error al obtener ítems eliminados: {str(e)}"
        )