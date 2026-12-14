"""Ficha técnica local de cada máquina. No consulta APIs externas."""

from datetime import datetime
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session, joinedload

import models
from auth import get_current_user, get_user_name_by_id, require_admin
from database import get_db
from item_categories import category_is_repairable, normalize_lookup
from item_images import MAX_BYTES, MEDIA_TYPES, _load_image, _save_processed, stored_image_path
from ficha_identidad import IDENTITY_IDENTIFICADA, argumentos_busqueda, leer_extras, pista_en_texto
from fuentes_publicas import buscar_despiece, despiece_publicado, precio_pieza_publicado, precios_publicados, proponer_ficha
from item_service import ItemServiceError
from repuestos import _load_disponibles, hints_by_unit, part_code_key, spare_public

router = APIRouter(prefix="/tecnica", tags=["tecnica"])
db_dependency = Annotated[Session, Depends(get_db)]

ESTADOS = (
    "funcionando",
    "con_falla",
    "en_diagnostico",
    "pendiente_repuesto",
    "en_reparacion",
    "reparada",
    "fuera_de_servicio",
    "dada_de_baja",
)

ESTADO_LABEL = {
    "funcionando": "Funcionando",
    "con_falla": "Con falla",
    "en_diagnostico": "En diagnóstico",
    "pendiente_repuesto": "Pendiente de repuesto",
    "en_reparacion": "En reparación",
    "reparada": "Reparada",
    "fuera_de_servicio": "Fuera de servicio",
    "dada_de_baja": "Dada de baja",
}

DECISIONES = ("pendiente", "reparar", "reemplazar")

CATALOG_FIELDS = (
    ("numero_comercial", "Número comercial"),
    ("variante", "Variante"),
    ("tipo", "Tipo"),
    ("tension", "Tensión"),
    ("potencia", "Potencia"),
    ("anio", "Año"),
)


def _clean(value) -> str:
    return str(value or "").strip()


def _optional_int(value, label: str):
    if value is None or value == "":
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{label} tiene que ser un número")
    if number < 0:
        raise HTTPException(status_code=400, detail=f"{label} no puede ser negativo")
    return number


def _date_text(value) -> Optional[str]:
    text = _clean(value)
    if not text:
        return None
    try:
        datetime.strptime(text[:10], "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="La fecha tiene que ser día, mes y año")
    return text[:10]


def _estado(value, required=False) -> Optional[str]:
    text = _clean(value)
    if not text:
        if required:
            raise HTTPException(status_code=400, detail="Elegí el estado")
        return None
    if text not in ESTADOS:
        raise HTTPException(status_code=400, detail="Ese estado no existe")
    return text


def _actor(db: Session, current_user: dict) -> tuple[int, str]:
    user_id = current_user["user_id"]
    return user_id, get_user_name_by_id(db, user_id)


def _audit(db, current_user, entity: str, entity_id, action: str, summary: str) -> None:
    user_id, name = _actor(db, current_user)
    db.add(models.CatalogoAuditoria(
        entity=entity,
        entity_id=entity_id,
        action=action,
        summary=(summary or "")[:500] or None,
        user_id=user_id,
        user_name=name,
        created_at=datetime.utcnow(),
    ))


def _machine(db: Session, unit_id: int):
    unit = db.query(models.ItemUnit).filter(models.ItemUnit.id == unit_id).first()
    if not unit:
        raise HTTPException(status_code=404, detail="No hay una máquina con ese código")
    item = db.query(models.Item).filter(models.Item.id == unit.item_id).first()
    if not item or not category_is_repairable(db, item.category):
        raise HTTPException(status_code=400, detail="Esta pieza no tiene gestión técnica")
    return unit, item


def _model_label(model: models.ModeloTecnico) -> str:
    brand = model.marca.name if model.marca else ""
    return " ".join(part for part in (brand, model.name) if part).strip()


def _filled_fields(model: models.ModeloTecnico) -> list:
    rows = []
    for key, label in CATALOG_FIELDS:
        raw = getattr(model, key)
        if key == "anio":
            if raw is None:
                rows.append({"key": key, "label": label, "value": "", "origen": "vacio"})
                continue
            text = str(raw)
            if model.anio_aproximado:
                text = f"{text} (aproximado)"
            rows.append({"key": key, "label": label, "value": text, "origen": "catalogo"})
            continue
        text = _clean(raw)
        rows.append({
            "key": key,
            "label": label,
            "value": text,
            "origen": "catalogo" if text else "vacio",
        })
    return rows


def _model_public(model: models.ModeloTecnico) -> dict:
    return {
        "id": model.id,
        "marca_id": model.marca_id,
        "marca": model.marca.name if model.marca else "",
        "nombre": model.name,
        "etiqueta": _model_label(model),
        "numero_comercial": model.numero_comercial or "",
        "variante": model.variante or "",
        "tipo": model.tipo or "",
        "tension": model.tension or "",
        "potencia": model.potencia or "",
        "anio": model.anio,
        "anio_aproximado": bool(model.anio_aproximado),
        "tiene_despiece": bool(model.despiece_filename),
        "campos": _filled_fields(model),
    }


def _load_model(db: Session, model_id: int) -> models.ModeloTecnico:
    model = (
        db.query(models.ModeloTecnico)
        .options(joinedload(models.ModeloTecnico.marca))
        .filter(models.ModeloTecnico.id == model_id)
        .first()
    )
    if not model:
        raise HTTPException(status_code=404, detail="Ese modelo no está en el catálogo")
    return model


def _place(unit: models.ItemUnit, item: models.Item) -> str:
    labels = {
        "en_stock": "En depósito",
        "retirada": "Fuera del depósito",
        "consumida": "Usada",
        "fuera_de_servicio": "Fuera de servicio",
        "tirada": "Tirada",
        "preparada": "Preparada",
    }
    base = labels.get(unit.status, unit.status or "")
    if unit.status == "en_stock" and item and item.shed:
        zone = item.zone.name if item.zone else ""
        where = item.shed.name
        if zone:
            where = f"{where} · {zone}"
        return where or base
    return base


def _model_keys(unit: models.ItemUnit, model: Optional[models.ModeloTecnico]) -> list[str]:
    keys = []
    for raw in (unit.modelo, _model_label(model) if model else ""):
        key = normalize_lookup(raw)
        if key and key not in keys:
            keys.append(key)
    return keys


def _spares_for_machine(db: Session, unit: models.ItemUnit, model) -> list:
    keys = set(_model_keys(unit, model))
    if not keys:
        return []
    rows = []
    seen = set()
    for spare in _load_disponibles(db):
        if spare.id in seen or spare.status != "disponible":
            continue
        names = {normalize_lookup(fit.model_name) for fit in (spare.modelos or [])}
        names.add(normalize_lookup(spare.source_model))
        names.discard("")
        if names.intersection(keys):
            seen.add(spare.id)
            rows.append(spare)
    return rows


def _quote_for_spare(db: Session, repuesto_id: int):
    return (
        db.query(models.Cotizacion)
        .filter(models.Cotizacion.repuesto_id == repuesto_id, models.Cotizacion.tipo == "repuesto")
        .order_by(models.Cotizacion.id.desc())
        .first()
    )


def _spare_line(db: Session, spare: models.Repuesto) -> dict:
    public = spare_public(spare)
    quote = _quote_for_spare(db, spare.id)
    public["costo"] = quote.precio if quote else None
    public["costo_faltante"] = quote is None
    return public


def _rules(db: Session) -> models.ReglaEvaluacion:
    row = db.query(models.ReglaEvaluacion).order_by(models.ReglaEvaluacion.id.asc()).first()
    if row:
        return row
    row = models.ReglaEvaluacion(corte_reparar=33, corte_reemplazar=50)
    db.add(row)
    db.flush()
    return row


def _append_estado(db, unit, estado, current_user, note: str) -> None:
    user_id, name = _actor(db, current_user)
    db.add(models.EventoTecnico(
        unit_id=unit.id,
        diagnostico=note,
        estado_tecnico=estado,
        user_id=user_id,
        user_name=name,
        created_at=datetime.utcnow(),
    ))
    unit.estado_tecnico = estado


class MarcaBody(BaseModel):
    name: str = ""


class ModeloBody(BaseModel):
    marca_id: Optional[int] = None
    marca: str = ""
    nombre: str = ""
    numero_comercial: str = ""
    variante: str = ""
    tipo: str = ""
    tension: str = ""
    potencia: str = ""
    anio: Optional[int] = None
    anio_aproximado: bool = False


class FichaBody(BaseModel):
    modelo_tecnico_id: Optional[int] = None
    desvincular: bool = False
    aplicar_modelo: bool = False
    numero_serie: str = ""
    fecha_adquisicion: str = ""
    observaciones_tecnicas: str = ""
    estado_tecnico: str = ""


class ComponenteBody(BaseModel):
    name: str = ""
    funcion: str = ""
    codigo_original: str = ""
    medidas: str = ""
    fallas: str = ""
    sort_order: int = 0


class EventoBody(BaseModel):
    falla: str = ""
    sintomas: str = ""
    sospecha: str = ""
    diagnostico: str = ""
    reparacion: str = ""
    repuestos_texto: str = ""
    repuestos_comprados: str = ""
    costo_repuestos: Optional[int] = None
    mano_obra: Optional[int] = None
    otros_costos: Optional[int] = None
    tecnico: str = ""
    fecha_ingreso: str = ""
    fecha_fin: str = ""
    estado_tecnico: str = ""


class CotizacionBody(BaseModel):
    tipo: str = "repuesto"
    descripcion: str = ""
    marca: str = ""
    modelo: str = ""
    proveedor: str = ""
    url: str = ""
    fecha: str = ""
    precio: Optional[int] = None
    repuesto_id: Optional[int] = None


class ReglaBody(BaseModel):
    corte_reparar: int = 33
    corte_reemplazar: int = 50


class DecisionBody(BaseModel):
    decision: str = "pendiente"
    note: str = ""


class UsarRepuestoBody(BaseModel):
    evento_id: int
    repuesto_id: int


class UsarArticuloBody(BaseModel):
    evento_id: int
    item_id: int
    code: str = ""
    quantity: int = 1
    person: str = ""
    costo: Optional[int] = None


class SolicitudBody(BaseModel):
    evento_id: Optional[int] = None
    name: str = ""
    part_number: str = ""
    quantity: int = 1
    note: str = ""


def _get_or_create_marca(db, current_user, name: str) -> models.Marca:
    label = _clean(name)
    key = normalize_lookup(label)
    if not key:
        raise HTTPException(status_code=400, detail="La marca necesita un nombre")
    found = db.query(models.Marca).filter(models.Marca.name_key == key).first()
    if found:
        return found
    row = models.Marca(name=label, name_key=key)
    db.add(row)
    db.flush()
    _audit(db, current_user, "marca", row.id, "alta", label)
    return row


def _apply_model_fields(row: models.ModeloTecnico, body: ModeloBody) -> None:
    nombre = _clean(body.nombre)
    if not nombre:
        raise HTTPException(status_code=400, detail="El modelo necesita un nombre")
    anio = body.anio
    if anio is not None and (anio < 1900 or anio > 2100):
        raise HTTPException(status_code=400, detail="El año no parece válido")
    if body.anio_aproximado and anio is None:
        raise HTTPException(status_code=400, detail="Si el año es aproximado, hay que escribir el año")
    row.name = nombre
    row.name_key = normalize_lookup(nombre)
    row.numero_comercial = _clean(body.numero_comercial) or None
    row.variante = _clean(body.variante) or None
    row.tipo = _clean(body.tipo) or None
    row.tension = _clean(body.tension) or None
    row.potencia = _clean(body.potencia) or None
    row.anio = anio
    row.anio_aproximado = bool(body.anio_aproximado) and anio is not None


@router.get("/buscar")
def buscar_catalogo(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    q: str = "",
):
    key = normalize_lookup(q)
    if len(key) < 2:
        return {"resultados": [], "catalogo_error": ""}
    try:
        rows = (
            db.query(models.ModeloTecnico)
            .options(joinedload(models.ModeloTecnico.marca))
            .order_by(models.ModeloTecnico.name.asc())
            .all()
        )
    except Exception:
        return {
            "resultados": [],
            "catalogo_error": "No se pudo leer el catálogo. La máquina se puede guardar igual.",
        }
    found = []
    for model in rows:
        label = normalize_lookup(_model_label(model))
        commercial = normalize_lookup(model.numero_comercial)
        name = normalize_lookup(model.name)
        if key in label or label in key or name in key or (commercial and commercial in key):
            found.append(_model_public(model))
        if len(found) >= 8:
            break
    return {"resultados": found, "catalogo_error": ""}


@router.post("/marcas")
def crear_marca(
    body: MarcaBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    row = _get_or_create_marca(db, current_user, body.name)
    db.commit()
    return {"id": row.id, "name": row.name}


@router.post("/modelos")
def crear_modelo(
    body: ModeloBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    if body.marca_id:
        marca = db.query(models.Marca).filter(models.Marca.id == body.marca_id).first()
        if not marca:
            raise HTTPException(status_code=404, detail="Esa marca no está en el catálogo")
    else:
        marca = _get_or_create_marca(db, current_user, body.marca)
    row = models.ModeloTecnico(marca_id=marca.id, name="pendiente", name_key="pendiente", created_at=datetime.utcnow())
    _apply_model_fields(row, body)
    taken = (
        db.query(models.ModeloTecnico)
        .filter(models.ModeloTecnico.marca_id == marca.id, models.ModeloTecnico.name_key == row.name_key)
        .first()
    )
    if taken:
        raise HTTPException(status_code=400, detail="Ese modelo ya está en el catálogo. Elegilo, no lo cargues de nuevo.")
    db.add(row)
    db.flush()
    _audit(db, current_user, "modelo", row.id, "alta", _model_label(row))
    db.commit()
    return _model_public(_load_model(db, row.id))


@router.put("/modelos/{modelo_id}")
def editar_modelo(
    modelo_id: int,
    body: ModeloBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    row = _load_model(db, modelo_id)
    if body.marca_id and body.marca_id != row.marca_id:
        marca = db.query(models.Marca).filter(models.Marca.id == body.marca_id).first()
        if not marca:
            raise HTTPException(status_code=404, detail="Esa marca no está en el catálogo")
        row.marca_id = marca.id
        row.marca = marca
    elif _clean(body.marca):
        marca = _get_or_create_marca(db, current_user, body.marca)
        row.marca_id = marca.id
        row.marca = marca
    _apply_model_fields(row, body)
    other = (
        db.query(models.ModeloTecnico)
        .filter(
            models.ModeloTecnico.marca_id == row.marca_id,
            models.ModeloTecnico.name_key == row.name_key,
            models.ModeloTecnico.id != row.id,
        )
        .first()
    )
    if other:
        raise HTTPException(status_code=400, detail="Ya hay otro modelo con esa marca y ese nombre")
    _audit(db, current_user, "modelo", row.id, "cambio", _model_label(row))
    db.commit()
    return _model_public(_load_model(db, row.id))


def _ficha_payload(db: Session, unit: models.ItemUnit, item: models.Item, catalog_error: str = "") -> dict:
    model = None
    if unit.modelo_tecnico_id and not catalog_error:
        model = (
            db.query(models.ModeloTecnico)
            .options(joinedload(models.ModeloTecnico.marca))
            .filter(models.ModeloTecnico.id == unit.modelo_tecnico_id)
            .first()
        )
    hints = hints_by_unit(db, [unit]).get(unit.id, {})
    estado = unit.estado_tecnico or "funcionando"
    return {
        "id": unit.id,
        "code": unit.code,
        "name": unit.name or "",
        "item_id": item.id,
        "item_name": item.name,
        "category": item.category,
        "status": unit.status,
        "place": _place(unit, item),
        "is_broken": bool(unit.is_broken),
        "modelo_texto": unit.modelo or "",
        "marca": unit.marca or "",
        "codigo_fabricante": unit.codigo_fabricante or "",
        "pista": pista_en_texto(unit.name, unit.modelo, item.name),
        "modelo_tecnico_id": unit.modelo_tecnico_id,
        "vinculo": "vinculado" if model else "pendiente",
        "modelo": _model_public(model) if model else None,
        "numero_serie": unit.numero_serie or "",
        "fecha_adquisicion": unit.fecha_adquisicion or "",
        "observaciones_tecnicas": unit.observaciones_tecnicas or "",
        "estado_tecnico": estado,
        "estado_label": ESTADO_LABEL.get(estado, estado),
        "estados": [{"value": key, "label": ESTADO_LABEL[key]} for key in ESTADOS],
        "catalogo_error": catalog_error,
        "needs": hints.get("needs", []),
        "spare_hints": hints.get("spare_hints", []),
        "foto_maquina": bool(unit.image_filename),
    }


@router.get("/unidades/{unit_id}")
def obtener_ficha(
    unit_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, item = _machine(db, unit_id)
    catalog_error = ""
    try:
        if unit.modelo_tecnico_id:
            _load_model(db, unit.modelo_tecnico_id)
    except HTTPException as exc:
        if exc.status_code == 404:
            catalog_error = "El modelo vinculado ya no está en el catálogo. Los datos de la máquina siguen guardados."
        else:
            raise
    except Exception:
        catalog_error = "No se pudo leer el catálogo. Se muestran los datos guardados en la máquina."
    return _ficha_payload(db, unit, item, catalog_error)


class SugerirIdentidadBody(BaseModel):
    marca: Optional[str] = None
    codigo: Optional[str] = None
    modelo: Optional[str] = None
    tipo: Optional[str] = None
    medidas: Optional[str] = None
    pistas: Optional[str] = None
    name: Optional[str] = None


@router.post("/sugerir-identidad")
def sugerir_identidad(
    body: SugerirIdentidadBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    clues = [
        body.name,
        body.marca,
        body.codigo,
        body.modelo,
        body.tipo,
        body.medidas,
        body.pistas,
    ]
    pista = pista_en_texto(*clues)
    marca = (body.marca or "").strip() or pista.get("marca") or ""
    codigo = (body.codigo or "").strip() or pista.get("codigo") or ""
    modelo = (body.modelo or "").strip() or pista.get("modelo") or codigo
    candidatos = []
    seen = set()

    def add(row):
        key = (
            normalize_lookup(row.get("marca")),
            part_code_key(row.get("codigo") or row.get("modelo") or ""),
        )
        if not key[0] and not key[1]:
            return
        if key in seen:
            return
        seen.add(key)
        candidatos.append(row)

    if marca and (codigo or modelo):
        try:
            found = proponer_ficha(marca, modelo or codigo, codigo or modelo)
            if found and not found.get("error"):
                add({
                    "fuente": "ficha_publica",
                    "marca": marca,
                    "modelo": found.get("denominacion") or found.get("modelo") or modelo,
                    "codigo": found.get("codigo_fabricante") or found.get("codigo") or codigo,
                    "detalle": " · ".join(
                        part for part in [
                            found.get("potencia"),
                            found.get("tension"),
                            found.get("velocidad"),
                            found.get("detalle"),
                        ] if part
                    ),
                })
        except Exception:
            pass

    needle = normalize_lookup(" ".join(str(part or "") for part in clues if part))
    if needle:
        for row in db.query(models.ModeloTecnico).options(joinedload(models.ModeloTecnico.marca)).limit(200).all():
            brand = row.marca.name if row.marca else ""
            blob = normalize_lookup(f"{brand} {row.name} {row.numero_comercial or ''} {row.variante or ''} {row.tipo or ''}")
            if needle in blob or any(token and token in blob for token in needle.split() if len(token) >= 3):
                add({
                    "fuente": "modelo_tecnico",
                    "marca": brand,
                    "modelo": row.name,
                    "codigo": row.numero_comercial or row.name,
                    "detalle": " · ".join(part for part in [row.tipo, row.potencia, row.tension] if part),
                    "modelo_tecnico_id": row.id,
                })
        try:
            for row in db.query(models.CatalogoVariante).limit(300).all():
                modelo_row = db.query(models.CatalogoModelo).filter(models.CatalogoModelo.id == row.modelo_id).first()
                if not modelo_row:
                    continue
                brand = db.query(models.CatalogoMarca).filter(models.CatalogoMarca.id == modelo_row.marca_id).first()
                brand_name = brand.name if brand else ""
                blob = normalize_lookup(
                    f"{brand_name} {modelo_row.name} {row.codigo_fabricante or ''} {row.denominacion or ''} {row.potencia or ''}"
                )
                if needle in blob or any(token and token in blob for token in needle.split() if len(token) >= 3):
                    add({
                        "fuente": "catalogo",
                        "marca": brand_name,
                        "modelo": modelo_row.name,
                        "codigo": row.codigo_fabricante or row.denominacion or "",
                        "detalle": " · ".join(part for part in [row.potencia, row.tension] if part),
                        "variante_id": row.id,
                    })
        except Exception:
            pass

    if pista.get("marca") or pista.get("codigo"):
        add({
            "fuente": "pista_texto",
            "marca": pista.get("marca") or "",
            "modelo": pista.get("modelo") or "",
            "codigo": pista.get("codigo") or "",
            "detalle": "Leído del nombre o de las pistas",
        })

    return {
        "pista": pista,
        "candidatos": candidatos[:20],
        "aviso": "" if candidatos else "No apareció ningún candidato claro. Sumá más pistas o abrí la máquina y mirá el código en el inducido/campo.",
    }


@router.post("/unidades/{unit_id}/aplicar-identidad")
def aplicar_identidad(
    unit_id: int,
    body: SugerirIdentidadBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, item = _machine(db, unit_id)
    marca = (body.marca or "").strip()
    codigo = (body.codigo or "").strip()
    if not marca or not codigo:
        raise HTTPException(status_code=400, detail="Para confirmar la identidad hacen falta marca y código")
    from ficha_identidad import guardar_identidad

    extras = leer_extras(unit.datos_extra)
    if (body.modelo or "").strip():
        extras = [row for row in extras if normalize_lookup(row.get("etiqueta")) != "modelo"]
        extras.append({"etiqueta": "modelo", "valor": body.modelo.strip()})
    guardar_identidad(unit, marca, codigo, extras, IDENTITY_IDENTIFICADA)
    db.commit()
    db.refresh(unit)
    return {
        "id": unit.id,
        "marca": unit.marca or "",
        "codigo_fabricante": unit.codigo_fabricante or "",
        "identity_status": unit.identity_status or "",
        "datos_extra": leer_extras(unit.datos_extra),
    }


@router.put("/unidades/{unit_id}")
def guardar_ficha(
    unit_id: int,
    body: FichaBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, item = _machine(db, unit_id)
    previous = unit.estado_tecnico or "funcionando"
    estado = _estado(body.estado_tecnico) or previous
    unit.numero_serie = _clean(body.numero_serie) or None
    unit.fecha_adquisicion = _date_text(body.fecha_adquisicion)
    unit.observaciones_tecnicas = _clean(body.observaciones_tecnicas) or None
    if body.desvincular:
        unit.modelo_tecnico_id = None
    elif body.modelo_tecnico_id:
        model = _load_model(db, body.modelo_tecnico_id)
        unit.modelo_tecnico_id = model.id
        label = _model_label(model)
        current = _clean(unit.modelo)
        if body.aplicar_modelo or not current or normalize_lookup(current) == normalize_lookup(label):
            unit.modelo = label
    if estado != previous:
        _append_estado(
            db,
            unit,
            estado,
            current_user,
            f"El estado pasó a {ESTADO_LABEL.get(estado, estado)}. Esto no da de baja la máquina.",
        )
    else:
        unit.estado_tecnico = estado
    db.commit()
    db.refresh(unit)
    return _ficha_payload(db, unit, item)


@router.get("/unidades/{unit_id}/eventos")
def listar_eventos(
    unit_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, _item = _machine(db, unit_id)
    rows = (
        db.query(models.EventoTecnico)
        .filter(models.EventoTecnico.unit_id == unit.id)
        .order_by(models.EventoTecnico.created_at.desc(), models.EventoTecnico.id.desc())
        .all()
    )
    ids = [row.id for row in rows]
    photos = db.query(models.EventoFoto).filter(models.EventoFoto.evento_id.in_(ids)).all() if ids else []
    used = db.query(models.EventoRepuesto).filter(models.EventoRepuesto.evento_id.in_(ids)).all() if ids else []
    by_photo = {}
    by_part = {}
    for photo in photos:
        by_photo.setdefault(photo.evento_id, []).append({"id": photo.id, "filename": photo.filename})
    for part in used:
        by_part.setdefault(part.evento_id, []).append({
            "id": part.id,
            "name": part.name,
            "quantity": part.quantity,
            "costo": part.costo,
            "repuesto_id": part.repuesto_id,
            "item_id": part.item_id,
            "solicitud_id": part.solicitud_id,
        })
    return {
        "eventos": [
            {
                "id": row.id,
                "falla": row.falla or "",
                "sintomas": row.sintomas or "",
                "sospecha": row.sospecha or "",
                "diagnostico": row.diagnostico or "",
                "reparacion": row.reparacion or "",
                "repuestos_texto": row.repuestos_texto or "",
                "repuestos_comprados": row.repuestos_comprados or "",
                "costo_repuestos": row.costo_repuestos,
                "mano_obra": row.mano_obra,
                "otros_costos": row.otros_costos,
                "tecnico": row.tecnico or "",
                "fecha_ingreso": row.fecha_ingreso or "",
                "fecha_fin": row.fecha_fin or "",
                "estado_tecnico": row.estado_tecnico or "",
                "estado_label": ESTADO_LABEL.get(row.estado_tecnico or "", row.estado_tecnico or ""),
                "user_name": row.user_name or "",
                "created_at": row.created_at.isoformat() if row.created_at else None,
                "fotos": by_photo.get(row.id, []),
                "usos": by_part.get(row.id, []),
            }
            for row in rows
        ]
    }


@router.post("/unidades/{unit_id}/eventos")
def crear_evento(
    unit_id: int,
    body: EventoBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, _item = _machine(db, unit_id)
    texts = [
        body.falla, body.sintomas, body.sospecha, body.diagnostico,
        body.reparacion, body.repuestos_texto, body.repuestos_comprados,
    ]
    if not any(_clean(part) for part in texts):
        raise HTTPException(status_code=400, detail="Contá qué pasó")
    estado = _estado(body.estado_tecnico) or (unit.estado_tecnico or "funcionando")
    user_id, name = _actor(db, current_user)
    row = models.EventoTecnico(
        unit_id=unit.id,
        falla=_clean(body.falla) or None,
        sintomas=_clean(body.sintomas) or None,
        sospecha=_clean(body.sospecha) or None,
        diagnostico=_clean(body.diagnostico) or None,
        reparacion=_clean(body.reparacion) or None,
        repuestos_texto=_clean(body.repuestos_texto) or None,
        repuestos_comprados=_clean(body.repuestos_comprados) or None,
        costo_repuestos=_optional_int(body.costo_repuestos, "El costo de repuestos"),
        mano_obra=_optional_int(body.mano_obra, "La mano de obra"),
        otros_costos=_optional_int(body.otros_costos, "Los otros costos"),
        tecnico=_clean(body.tecnico) or None,
        fecha_ingreso=_date_text(body.fecha_ingreso),
        fecha_fin=_date_text(body.fecha_fin),
        estado_tecnico=estado,
        user_id=user_id,
        user_name=name,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    unit.estado_tecnico = estado
    db.commit()
    db.refresh(row)
    return {"id": row.id}


@router.post("/eventos/{evento_id}/fotos")
async def subir_foto_evento(
    evento_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    file: UploadFile = File(...),
):
    event = db.query(models.EventoTecnico).filter(models.EventoTecnico.id == evento_id).first()
    if not event:
        raise HTTPException(status_code=404, detail="Ese registro no existe")
    _machine(db, event.unit_id)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="El archivo está vacío")
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=400, detail="La imagen no puede superar los 8 MB")
    img = _load_image(data)
    filename = _save_processed(event.id, img)
    row = models.EventoFoto(evento_id=event.id, filename=filename, created_at=datetime.utcnow())
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "filename": row.filename}


@router.get("/eventos/{evento_id}/fotos/{foto_id}")
def ver_foto_evento(evento_id: int, foto_id: int, db: db_dependency):
    row = (
        db.query(models.EventoFoto)
        .filter(models.EventoFoto.id == foto_id, models.EventoFoto.evento_id == evento_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="No se encontró la foto")
    path = stored_image_path(row.filename)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="No se encontró el archivo de imagen")
    return FileResponse(path, media_type=MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream"))


def _event_for_unit(db, unit_id: int, evento_id: int) -> models.EventoTecnico:
    event = (
        db.query(models.EventoTecnico)
        .filter(models.EventoTecnico.id == evento_id, models.EventoTecnico.unit_id == unit_id)
        .first()
    )
    if not event:
        raise HTTPException(status_code=404, detail="Ese registro no es de esta máquina")
    return event


@router.post("/unidades/{unit_id}/usar-repuesto")
def usar_repuesto(
    unit_id: int,
    body: UsarRepuestoBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, _item = _machine(db, unit_id)
    event = _event_for_unit(db, unit.id, body.evento_id)
    spare = (
        db.query(models.Repuesto)
        .options(joinedload(models.Repuesto.modelos))
        .filter(models.Repuesto.id == body.repuesto_id)
        .first()
    )
    if not spare or spare.status != "disponible":
        raise HTTPException(status_code=400, detail="Ese repuesto no está disponible")
    quote = _quote_for_spare(db, spare.id)
    spare.status = "usado"
    db.add(models.EventoRepuesto(
        evento_id=event.id,
        repuesto_id=spare.id,
        name=spare.name,
        quantity=int(spare.quantity or 1),
        costo=quote.precio if quote else None,
    ))
    db.commit()
    return {"ok": True, "costo": quote.precio if quote else None, "costo_faltante": quote is None}


@router.post("/unidades/{unit_id}/usar-articulo")
def usar_articulo(
    unit_id: int,
    body: UsarArticuloBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, _item = _machine(db, unit_id)
    event = _event_for_unit(db, unit.id, body.evento_id)
    item = db.query(models.Item).filter(models.Item.id == body.item_id, models.Item.status == 1).first()
    if not item:
        raise HTTPException(status_code=404, detail="Ese artículo no está en el depósito")
    quantity = int(body.quantity or 0)
    if quantity < 1:
        raise HTTPException(status_code=400, detail="La cantidad tiene que ser mayor a cero")
    if int(item.actualAmount or 0) < quantity:
        raise HTTPException(status_code=400, detail="No hay suficiente stock")
    from stock_reservation import available_inner_quantity, available_quantity, consume_prepared_quantity
    from unit_service import align_depot_zones, link_history_units, take_inner_quantity, take_units_out
    from zone_stock import take_item_zone_stock

    units = []
    unit_amounts = None
    try:
        if item.inner_quantity:
            if not _clean(body.code):
                raise ItemServiceError("Elegí el código")
            from unit_service import find_unit_by_code
            stock_unit = find_unit_by_code(db, body.code)
            if not stock_unit or stock_unit.item_id != item.id:
                raise ItemServiceError("El código no pertenece a este artículo")
            room = available_inner_quantity(db, stock_unit, None)
            if quantity > room:
                raise ItemServiceError(f"En {stock_unit.code} quedan {room} disponibles")
            units = [take_inner_quantity(stock_unit, quantity, consume=True)]
            align_depot_zones(db, units[0], item)
            unit_amounts = {units[0].id: quantity}
        elif item.track_units:
            if not _clean(body.code):
                raise ItemServiceError("Elegí el código")
            units = take_units_out(db, item, quantity, [body.code], consume=True)
        else:
            available = available_quantity(db, item)
            if quantity > available:
                raise ItemServiceError(f"Solo hay {available} disponibles")
            take_item_zone_stock(db, item, quantity, None)
    except ItemServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    item.actualAmount = int(item.actualAmount or 0) - quantity
    item.totalAmount = max(0, int(item.totalAmount or 0) - quantity)
    if item.inner_quantity and units:
        consume_prepared_quantity(db, item_id=item.id, unit_id=units[0].id, amount=quantity)
    elif item.track_units and units:
        for taken in units:
            consume_prepared_quantity(db, item_id=item.id, unit_id=taken.id, amount=1)
    elif not item.track_units:
        consume_prepared_quantity(db, item_id=item.id, amount=quantity)

    from historial import now as history_now

    user_id, user_name = _actor(db, current_user)
    person = _clean(body.person) or user_name
    note = f"Usado en la reparación de {unit.code}"
    history = models.History(
        itemId=item.id,
        userId=user_id,
        userName=user_name,
        action=models.ActionEnum.uso_galpon,
        personWhoTook=person,
        amountRetired=quantity,
        amountNotReturned=None,
        date=history_now(),
        place=f"Usado en {unit.code}",
        note=note,
        turnback=True,
    )
    db.add(history)
    db.flush()
    if units:
        link_history_units(db, history.id, units, unit_amounts)
    db.add(models.EventoRepuesto(
        evento_id=event.id,
        item_id=item.id,
        unit_id=units[0].id if units else None,
        name=item.name,
        quantity=quantity,
        costo=_optional_int(body.costo, "El valor"),
    ))
    db.commit()
    return {"ok": True, "codigo": units[0].code if units else ""}


@router.post("/unidades/{unit_id}/solicitudes")
def crear_solicitud(
    unit_id: int,
    body: SolicitudBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, _item = _machine(db, unit_id)
    name = _clean(body.name)
    if not name:
        raise HTTPException(status_code=400, detail="Decí qué hay que comprar")
    quantity = int(body.quantity or 1)
    if quantity < 1:
        quantity = 1
    if body.evento_id:
        _event_for_unit(db, unit.id, body.evento_id)
    user_id, user_name = _actor(db, current_user)
    row = models.SolicitudCompra(
        unit_id=unit.id,
        evento_id=body.evento_id,
        name=name,
        part_number=_clean(body.part_number) or None,
        quantity=quantity,
        note=_clean(body.note) or None,
        user_id=user_id,
        user_name=user_name,
        status="pendiente",
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id}


def _aviso_despiece_incompleto(unit, model, pista) -> str:
    nombre = (pista or {}).get("texto") or unit.name or "esta pieza"
    partes = []
    if pista.get("marca") and (pista.get("codigo") or pista.get("modelo")):
        partes.append(f"Del nombre se lee {pista['marca']} {pista.get('modelo') or pista.get('codigo')}.")
    elif pista.get("marca"):
        partes.append(f"Del nombre se lee la marca {pista['marca']}, pero no el código del modelo.")
    else:
        partes.append(f"Del nombre «{nombre}» no se lee una marca ni un código de modelo.")
    if not (str(unit.marca or "").strip() and str(unit.codigo_fabricante or "").strip()):
        partes.append("En la pieza faltan la marca y el código del fabricante. Se cargan en Actualizar stock.")
    if not model:
        partes.append("No hay un modelo guardado. Elegirlo en la ficha no alcanza: hay que tocar Guardar ficha.")
    elif not (str(unit.codigo_fabricante or "").strip() or model.numero_comercial):
        partes.append(
            f"Está vinculada a {_model_label(model)}, pero falta el código del fabricante. "
            "Ese código es el del modelo, no el número de serie de esta máquina."
        )
    partes.append("El número de serie no se usa para buscar el despiece.")
    return " ".join(partes)


@router.get("/unidades/{unit_id}/despiece")
def obtener_despiece(
    unit_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, item = _machine(db, unit_id)
    marca, modelo_nombre, codigo, tension_pieza = argumentos_busqueda(unit)
    tiene_identidad = bool(marca and codigo)
    pista = pista_en_texto(unit.name, unit.modelo, item.name)
    model = None
    rows = []
    if unit.modelo_tecnico_id:
        try:
            model = _load_model(db, unit.modelo_tecnico_id)
        except Exception:
            if not tiene_identidad:
                return {
                    "modelo": None,
                    "componentes": [],
                    "tiene_imagen": False,
                    "aviso": "No se pudo leer el catálogo. El despiece queda vacío.",
                }
        if model:
            rows = (
                db.query(models.ModeloComponente)
                .filter(models.ModeloComponente.modelo_id == model.id)
                .order_by(models.ModeloComponente.sort_order.asc(), models.ModeloComponente.id.asc())
                .all()
            )
    leido_del_nombre = False
    if tiene_identidad:
        try:
            publicado = buscar_despiece(marca, modelo_nombre, codigo, tension_pieza)
        except Exception:
            publicado = {
                "fuente": "",
                "productos": [],
                "error": "No se pudo consultar el despiece publicado.",
            }
        else:
            pista_modelo = (pista.get("modelo") or "").strip()
            if (
                not (publicado.get("productos") or [])
                and pista_modelo
                and normalize_lookup(pista_modelo) != normalize_lookup(codigo)
            ):
                from fuentes_publicas import _is_bosch

                if _is_bosch(marca):
                    try:
                        alterno = buscar_despiece(marca, pista_modelo, "", tension_pieza)
                    except Exception:
                        alterno = None
                    if alterno and alterno.get("productos"):
                        publicado = alterno
                        leido_del_nombre = True
    elif model:
        try:
            publicado = despiece_publicado(db, model)
        except Exception:
            publicado = {
                "fuente": "",
                "productos": [],
                "error": "No se pudo consultar el despiece publicado.",
            }
    elif pista["marca"] and (pista["codigo"] or pista["modelo"]):
        from fichas_marcas import marca_fuente
        from fuentes_publicas import _is_bosch

        if _is_bosch(pista["marca"]) or marca_fuente(pista["marca"]):
            leido_del_nombre = True
            try:
                publicado = buscar_despiece(
                    pista["marca"],
                    pista["modelo"] or pista["codigo"],
                    pista["codigo"] or pista["modelo"],
                    tension_pieza,
                )
            except Exception:
                publicado = {
                    "fuente": "",
                    "productos": [],
                    "error": "No se pudo consultar la página del fabricante.",
                }
        else:
            publicado = {
                "fuente": "",
                "productos": [],
                "error": (
                    f"En el nombre aparece {pista['marca']} {pista['modelo'] or pista['codigo']}. "
                    f"No hay ficha pública conectada para {pista['marca']}."
                ),
            }
    else:
        publicado = {"fuente": "", "productos": [], "error": ""}
    productos = publicado.get("productos") or []
    if productos:
        if publicado.get("solo_ficha"):
            aviso = f"Ficha publicada por {publicado.get('fuente') or 'el fabricante'}. Esa página no trae la lista de componentes."
        else:
            aviso = f"Despiece publicado por {publicado.get('fuente') or 'el fabricante'}."
        if leido_del_nombre and tiene_identidad:
            aviso = (
                f"El código {codigo} no está en la ficha. "
                f"Se leyó del nombre: {pista['marca']} {pista['modelo']}. "
            ) + aviso
        elif leido_del_nombre:
            aviso = f"Se leyó del nombre: {pista['marca']} {pista['modelo'] or pista['codigo']}. " + aviso
        tension_cargada = tension_pieza or (model.tension if model else "")
        if any(not row.get("tension_confirmada") for row in productos) and (tension_cargada or "").strip():
            aviso += " La página no confirma la tensión cargada."
    elif publicado.get("error"):
        aviso = publicado["error"]
    else:
        aviso = _aviso_despiece_incompleto(unit, model, pista)
    db.commit()
    return {
        "modelo": _model_public(model) if model else None,
        "tiene_imagen": bool(model and model.despiece_filename),
        "publicado": publicado,
        "aviso": aviso,
        "componentes": [
            {
                "id": row.id,
                "name": row.name,
                "funcion": row.funcion,
                "codigo_original": row.codigo_original or "",
                "medidas": row.medidas or "",
                "fallas": row.fallas or "",
                "sort_order": row.sort_order,
            }
            for row in rows
        ],
    }


@router.post("/modelos/{modelo_id}/componentes")
def crear_componente(
    modelo_id: int,
    body: ComponenteBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    model = _load_model(db, modelo_id)
    name = _clean(body.name)
    funcion = _clean(body.funcion)
    if not name:
        raise HTTPException(status_code=400, detail="El componente necesita un nombre")
    if not funcion:
        raise HTTPException(status_code=400, detail="Contá para qué sirve")
    row = models.ModeloComponente(
        modelo_id=model.id,
        name=name,
        funcion=funcion,
        codigo_original=_clean(body.codigo_original) or None,
        medidas=_clean(body.medidas) or None,
        fallas=_clean(body.fallas) or None,
        sort_order=int(body.sort_order or 0),
    )
    db.add(row)
    db.flush()
    _audit(db, current_user, "componente", row.id, "alta", f"{name} en {_model_label(model)}")
    db.commit()
    db.refresh(row)
    return {"id": row.id}


@router.delete("/componentes/{componente_id}")
def borrar_componente(
    componente_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    row = db.query(models.ModeloComponente).filter(models.ModeloComponente.id == componente_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Ese componente no está")
    _audit(db, current_user, "componente", row.id, "baja", row.name)
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/modelos/{modelo_id}/despiece")
async def subir_despiece(
    modelo_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    file: UploadFile = File(...),
):
    require_admin(current_user)
    model = _load_model(db, modelo_id)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="El archivo está vacío")
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=400, detail="La imagen no puede superar los 8 MB")
    img = _load_image(data)
    if model.despiece_filename:
        old = stored_image_path(model.despiece_filename)
        if old.is_file():
            old.unlink()
    model.despiece_filename = _save_processed(model.id, img)
    _audit(db, current_user, "modelo", model.id, "despiece", "Imagen de despiece del fabricante")
    db.commit()
    return {"ok": True, "tiene_imagen": True}


@router.get("/modelos/{modelo_id}/despiece")
def ver_despiece(modelo_id: int, db: db_dependency):
    model = db.query(models.ModeloTecnico).filter(models.ModeloTecnico.id == modelo_id).first()
    if not model or not model.despiece_filename:
        raise HTTPException(status_code=404, detail="Este modelo no tiene imagen de despiece")
    path = stored_image_path(model.despiece_filename)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="No se encontró el archivo de imagen")
    return FileResponse(path, media_type=MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream"))


def _quote_public(row: models.Cotizacion) -> dict:
    return {
        "id": row.id,
        "tipo": row.tipo,
        "descripcion": row.descripcion,
        "marca": row.marca or "",
        "modelo": row.modelo or "",
        "proveedor": row.proveedor or "",
        "url": row.url or "",
        "fecha": row.fecha or "",
        "precio": row.precio,
        "repuesto_id": row.repuesto_id,
    }


def _evaluar(db: Session, unit: models.ItemUnit) -> dict:
    rules = _rules(db)
    model = None
    if unit.modelo_tecnico_id:
        model = (
            db.query(models.ModeloTecnico)
            .options(joinedload(models.ModeloTecnico.marca))
            .filter(models.ModeloTecnico.id == unit.modelo_tecnico_id)
            .first()
        )
    events = (
        db.query(models.EventoTecnico)
        .filter(models.EventoTecnico.unit_id == unit.id)
        .order_by(models.EventoTecnico.id.desc())
        .all()
    )
    latest = events[0] if events else None
    quotes = (
        db.query(models.Cotizacion)
        .filter(models.Cotizacion.unit_id == unit.id)
        .order_by(models.Cotizacion.id.desc())
        .all()
    )
    buys = [row for row in quotes if row.tipo == "repuesto" and not row.repuesto_id]
    tools = [row for row in quotes if row.tipo == "herramienta"]
    replacement = tools[0] if tools else None
    depot = [_spare_line(db, spare) for spare in _spares_for_machine(db, unit, model)]
    hints = hints_by_unit(db, [unit]).get(unit.id, {}).get("spare_hints", [])
    hint_ids = {row["id"] for row in hints}
    used_ids = set()
    used_lines = []
    if events:
        used_lines = (
            db.query(models.EventoRepuesto)
            .filter(models.EventoRepuesto.evento_id.in_([row.id for row in events]))
            .all()
        )
        used_ids = {row.repuesto_id for row in used_lines if row.repuesto_id}
    needed = [row for row in depot if row["id"] in hint_ids and row["id"] not in used_ids]
    missing = [row["name"] for row in needed if row["costo_faltante"]]
    missing.extend(row.name for row in used_lines if row.costo is None)
    depot_cost = sum(int(row["costo"]) for row in needed if row["costo"] is not None)
    used_cost = sum(int(row.costo) for row in used_lines if row.costo is not None)
    buy_cost = sum(int(row.precio) for row in buys)
    labor = latest.mano_obra if latest else None
    other = latest.otros_costos if latest else None
    part_cost_declared = latest.costo_repuestos if latest else None
    itemized = bool(needed) or bool(buys) or bool(used_lines)
    faltan = list(dict.fromkeys(missing))
    if not itemized and part_cost_declared is None:
        faltan.append("repuestos")
    if labor is None:
        faltan.append("mano de obra")
    if other is None:
        faltan.append("otros costos")
    if replacement is None:
        faltan.append("precio de una herramienta nueva")
    repair_total = None
    ratio = None
    recomendacion = "Cargá los costos para comparar. Un costo que no está no se toma como cero."
    parts_total = (depot_cost + used_cost + buy_cost) if itemized else int(part_cost_declared or 0)
    if not faltan:
        repair_total = parts_total + int(labor) + int(other)
        if replacement.precio <= 0:
            recomendacion = "El precio de la herramienta nueva tiene que ser mayor a cero."
        else:
            ratio = repair_total / replacement.precio
            low = rules.corte_reparar / 100
            high = rules.corte_reemplazar / 100
            age = unit.fecha_adquisicion or "no hay fecha de compra"
            estado = ESTADO_LABEL.get(unit.estado_tecnico or "funcionando", "")
            stock = "hay repuesto en el depósito" if any(not row["costo_faltante"] for row in needed) else "no hay repuesto marcado en el depósito"
            if ratio < low:
                recomendacion = "Conviene mirar la reparación: cuesta menos del corte cargado."
            elif ratio <= high:
                recomendacion = (
                    f"Está entre los dos cortes. Mirá la antigüedad ({age}), el estado ({estado}) y si {stock}."
                )
            else:
                recomendacion = "Conviene mirar el reemplazo: la reparación pasa el corte cargado."
    else:
        recomendacion = "Falta un costo: " + ", ".join(faltan) + ". No se toma como cero."
    decision = (
        db.query(models.EvaluacionDecision)
        .filter(models.EvaluacionDecision.unit_id == unit.id)
        .order_by(models.EvaluacionDecision.id.desc())
        .first()
    )
    solicitudes = (
        db.query(models.SolicitudCompra)
        .filter(models.SolicitudCompra.unit_id == unit.id)
        .order_by(models.SolicitudCompra.id.desc())
        .all()
    )
    return {
        "reglas": {"corte_reparar": rules.corte_reparar, "corte_reemplazar": rules.corte_reemplazar},
        "cotizaciones": [_quote_public(row) for row in quotes],
        "repuestos_deposito": depot,
        "repuestos_necesarios": needed,
        "faltan": faltan,
        "costo_deposito": depot_cost,
        "costo_usados": used_cost,
        "costo_compra": buy_cost,
        "mano_obra": labor,
        "otros_costos": other,
        "costo_repuestos_declarado": part_cost_declared,
        "reparacion": repair_total,
        "reemplazo": replacement.precio if replacement else None,
        "reemplazo_detalle": _quote_public(replacement) if replacement else None,
        "recomendacion": recomendacion,
        "decision": {
            "decision": decision.decision,
            "note": decision.note or "",
            "user_name": decision.user_name or "",
            "created_at": decision.created_at.isoformat() if decision and decision.created_at else None,
        } if decision else None,
        "solicitudes": [
            {
                "id": row.id,
                "name": row.name,
                "part_number": row.part_number or "",
                "quantity": row.quantity,
                "note": row.note or "",
                "user_name": row.user_name or "",
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in solicitudes
        ],
        "aviso": "La recomendación no da de baja la máquina. Si seguir usándola es inseguro, lo define un responsable.",
        "fecha_adquisicion": unit.fecha_adquisicion or "",
        "estado_label": ESTADO_LABEL.get(unit.estado_tecnico or "funcionando", ""),
    }


def _guardar_precios_publicados(db, unit, model):
    if not model:
        return [], ""
    rows, error = precios_publicados(db, model)
    if not rows and not (error or "").startswith("No hay una publicación"):
        return [], error
    (
        db.query(models.Cotizacion)
        .filter(
            models.Cotizacion.unit_id == unit.id,
            models.Cotizacion.proveedor == "Mercado Libre",
            models.Cotizacion.tipo == "herramienta",
        )
        .delete(synchronize_session=False)
    )
    for row in sorted(rows, key=lambda item: item["precio"], reverse=True):
        db.add(models.Cotizacion(
            unit_id=unit.id,
            modelo_tecnico_id=model.id,
            tipo="herramienta",
            descripcion=row["titulo"][:240],
            marca=model.marca.name if model.marca else None,
            modelo=model.name,
            proveedor="Mercado Libre",
            url=row["url"],
            fecha=row.get("fecha"),
            precio=int(row["precio"]),
            created_at=datetime.utcnow(),
        ))
    db.flush()
    api_down = (error or "").startswith("Mercado Libre") or (error or "").startswith("No se pudo")
    if not api_down:
        _guardar_precios_de_piezas(db, unit, model)
    return rows, error


def _guardar_precios_de_piezas(db, unit, model):
    if not model:
        return
    spares = [spare for spare in _spares_for_machine(db, unit, model) if part_code_key(spare.part_number)]
    for spare in spares[:3]:
        chosen, error = precio_pieza_publicado(db, model, spare.part_number)
        if (error or "").startswith("Mercado Libre") or (error or "").startswith("No se pudo"):
            return
        if not chosen:
            continue
        (
            db.query(models.Cotizacion)
            .filter(
                models.Cotizacion.repuesto_id == spare.id,
                models.Cotizacion.proveedor == "Mercado Libre",
            )
            .delete(synchronize_session=False)
        )
        db.add(models.Cotizacion(
            unit_id=unit.id,
            modelo_tecnico_id=model.id,
            repuesto_id=spare.id,
            tipo="repuesto",
            descripcion=chosen["titulo"][:240],
            marca=model.marca.name if model.marca else None,
            modelo=model.name,
            proveedor="Mercado Libre",
            url=chosen["url"],
            fecha=chosen.get("fecha"),
            precio=int(chosen["precio"]),
            created_at=datetime.utcnow(),
        ))
    db.flush()


@router.get("/unidades/{unit_id}/evaluacion")
def obtener_evaluacion(
    unit_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, _item = _machine(db, unit_id)
    model = None
    if unit.modelo_tecnico_id:
        model = (
            db.query(models.ModeloTecnico)
            .options(joinedload(models.ModeloTecnico.marca))
            .filter(models.ModeloTecnico.id == unit.modelo_tecnico_id)
            .first()
        )
    publicados, precio_error = _guardar_precios_publicados(db, unit, model)
    payload = _evaluar(db, unit)
    payload["publicados"] = publicados
    payload["precio_error"] = precio_error
    if not model:
        payload["precio_error"] = "Vinculá la marca y el modelo para buscar el precio publicado."
    db.commit()
    return payload


@router.post("/unidades/{unit_id}/cotizaciones")
def crear_cotizacion(
    unit_id: int,
    body: CotizacionBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    unit, _item = _machine(db, unit_id)
    tipo = _clean(body.tipo)
    if tipo not in ("repuesto", "herramienta"):
        raise HTTPException(status_code=400, detail="La cotización es de un repuesto o de una herramienta nueva")
    descripcion = _clean(body.descripcion)
    if not descripcion:
        raise HTTPException(status_code=400, detail="Decí qué se está cotizando")
    precio = _optional_int(body.precio, "El precio")
    if precio is None:
        raise HTTPException(status_code=400, detail="Falta el precio")
    if body.repuesto_id:
        spare = db.query(models.Repuesto).filter(models.Repuesto.id == body.repuesto_id).first()
        if not spare:
            raise HTTPException(status_code=404, detail="Ese repuesto no está")
    user_id, _name = _actor(db, current_user)
    row = models.Cotizacion(
        unit_id=unit.id,
        modelo_tecnico_id=unit.modelo_tecnico_id,
        repuesto_id=body.repuesto_id,
        tipo=tipo,
        descripcion=descripcion,
        marca=_clean(body.marca) or None,
        modelo=_clean(body.modelo) or None,
        proveedor=_clean(body.proveedor) or None,
        url=_clean(body.url) or None,
        fecha=_date_text(body.fecha),
        precio=precio,
        user_id=user_id,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _quote_public(row)


@router.put("/reglas")
def guardar_reglas(
    body: ReglaBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    low = int(body.corte_reparar)
    high = int(body.corte_reemplazar)
    if low < 1 or high > 99 or low >= high:
        raise HTTPException(status_code=400, detail="El primer corte tiene que ser menor que el segundo, entre 1 y 99")
    row = _rules(db)
    row.corte_reparar = low
    row.corte_reemplazar = high
    _audit(db, current_user, "regla", row.id, "cambio", f"Reparar bajo {low}%. Reemplazo sobre {high}%.")
    db.commit()
    return {"corte_reparar": row.corte_reparar, "corte_reemplazar": row.corte_reemplazar}


@router.post("/unidades/{unit_id}/decision")
def guardar_decision(
    unit_id: int,
    body: DecisionBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    unit, _item = _machine(db, unit_id)
    decision = _clean(body.decision)
    if decision not in DECISIONES:
        raise HTTPException(status_code=400, detail="La decisión es pendiente, reparar o reemplazar")
    user_id, name = _actor(db, current_user)
    row = models.EvaluacionDecision(
        unit_id=unit.id,
        decision=decision,
        note=_clean(body.note) or None,
        user_id=user_id,
        user_name=name,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.commit()
    return {"decision": row.decision, "note": row.note or "", "user_name": name}
