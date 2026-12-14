"""Catálogo técnico de marcas, variantes y piezas. No mueve el stock del depósito."""

from datetime import datetime
from typing import Annotated, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

import models
from auth import get_current_user, get_user_name_by_id, require_admin
from database import get_db
from fichas_marcas import MUESTRAS, marca_fuente
from fuentes_publicas import _is_bosch, proponer_ficha
from item_categories import normalize_lookup
from repuestos import part_code_key

router = APIRouter(prefix="/api/catalog", tags=["catalogo"])
db_dependency = Annotated[Session, Depends(get_db)]

ESTADOS = {
    "confirmada_fabricante": "Confirmada por fabricante",
    "confirmada_proveedor": "Confirmada por proveedor",
    "verificada_fisicamente": "Verificada físicamente",
    "probable": "Equivalencia técnica probable",
    "pendiente": "Pendiente de verificar",
    "incompatible": "Incompatible",
}
CONFIRMADAS = {"confirmada_fabricante", "confirmada_proveedor", "verificada_fisicamente"}
CLASES_FUENTE = {"oficial", "distribuidor", "manual", "medicion"}
KINDS_DOCUMENTO = {"manual_usuario", "despiece", "foto", "documento"}
TIPOS_MAQUINA = (
    "Amoladora",
    "Taladro",
    "Rotomartillo",
    "Martillo demoledor",
    "Atornillador",
    "Sierra circular",
    "Sierra caladora",
    "Lijadora",
)
ATRIBUTOS = {
    "inducido": (
        ("Largo total", "mm"),
        ("Largo del eje", "mm"),
        ("Diámetro del eje", "mm"),
        ("Diámetro del paquete de chapas", "mm"),
        ("Diámetro del colector", "mm"),
        ("Largo del colector", "mm"),
        ("Cantidad de delgas", ""),
        ("Cantidad de ranuras", ""),
        ("Número de dientes del piñón", ""),
        ("Dimensiones del piñón", "mm"),
        ("Posición de rodamientos", ""),
        ("Características eléctricas", ""),
        ("Potencia", ""),
        ("Tensión", ""),
    ),
    "estator": (
        ("Dimensiones", ""),
        ("Geometría", ""),
        ("Cantidad de bobinas", ""),
        ("Conexiones", ""),
        ("Características eléctricas", ""),
        ("Posición de montaje", ""),
    ),
}
BOSCH_PAGE = "https://www.bosch-professional.com/ar/es/products/gws-700-06013A30H0"
BOSCH_FINDER = "https://www.boschtoolservice.com/ar/es/bosch-pt/spareparts/search"
BOSCH_CODE = "3601CA30H1"
BOSCH_IMAGE = (
    "https://www.bosch-professional.com/ar/es/ocsmedia/321290-82/"
    "product-image/166x164/amoladora-pro-gws-700-06013a30h0.png"
)
BOSCH_DOCS = (
    ("foto", "PRO GWS 700", BOSCH_IMAGE),
    ("manual_usuario", "o322578v21_160992A54N_201908.pdf", "https://www.bosch-professional.com/binary/manualsmedia/o322578v21_160992A54N_201908.pdf"),
    ("manual_usuario", "o354661v21_160992A6ED_202101.pdf", "https://www.bosch-professional.com/binary/manualsmedia/o354661v21_160992A6ED_202101.pdf"),
    ("manual_usuario", "o671637v21_160992AH8J_202609.pdf", "https://www.bosch-professional.com/binary/manualsmedia/o671637v21_160992AH8J_202609.pdf"),
    ("documento", "Garantía publicada por Bosch", "https://www.bosch-professional.com/binary/manualsmedia/o393368v21_Warranty_carf_F000622271.pdf"),
    ("documento", "o632715v32_DC-E-R7-671-1_GWS_700", "https://www.bosch-professional.com/binary/manualsmedia/o632715v32_DC-E-R7-671-1_GWS_700__-_Vence_12-05-27.pdf"),
)


def _clean(value) -> str:
    return str(value or "").strip()


def _actor(db: Session, current_user: dict) -> tuple[int, str]:
    user_id = current_user["user_id"]
    return user_id, get_user_name_by_id(db, user_id)


def _audit(db, current_user, entity: str, entity_id, action: str, summary: str, user_name: str = "") -> None:
    user_id = None
    name = user_name
    if current_user:
        user_id, name = _actor(db, current_user)
    db.add(models.CatalogoAuditoria(
        entity=entity,
        entity_id=entity_id,
        action=action,
        summary=(summary or "")[:500] or None,
        user_id=user_id,
        user_name=name or None,
        created_at=datetime.utcnow(),
    ))


def _optional_int(value, label: str):
    if value is None or value == "":
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"{label} tiene que ser un número")
    return number


def _year(value, label: str):
    number = _optional_int(value, label)
    if number is None:
        return None
    if number < 1950 or number > 2100:
        raise HTTPException(status_code=400, detail=f"{label} queda fuera del rango")
    return number


def _today() -> str:
    return datetime.now().date().isoformat()


def _one(db, model, row_id: int, missing: str):
    row = db.query(model).filter(model.id == row_id).first()
    if not row:
        raise HTTPException(status_code=404, detail=missing)
    return row


def _fuente_public(row) -> Optional[dict]:
    if not row:
        return None
    return {
        "id": row.id,
        "titulo": row.titulo,
        "url": row.url or "",
        "clase": row.clase,
        "nota": row.nota or "",
        "consultado_en": row.consultado_en or "",
    }


def _marca_public(row) -> dict:
    return {"id": row.id, "name": row.name}


def _tipo_public(row) -> dict:
    return {"id": row.id, "name": row.name, "sort_order": row.sort_order}


def _modelo_public(db, row) -> dict:
    marca = db.query(models.CatalogoMarca).filter(models.CatalogoMarca.id == row.marca_id).first()
    tipo = db.query(models.CatalogoTipo).filter(models.CatalogoTipo.id == row.tipo_id).first()
    return {
        "id": row.id,
        "name": row.name,
        "marca_id": row.marca_id,
        "marca": marca.name if marca else "",
        "tipo_id": row.tipo_id,
        "tipo": tipo.name if tipo else "",
    }


def _variante_brief(row) -> dict:
    return {
        "id": row.id,
        "modelo_id": row.modelo_id,
        "codigo_fabricante": row.codigo_fabricante or "",
        "denominacion": row.denominacion or "",
        "tension": row.tension or "",
        "potencia": row.potencia or "",
        "velocidad": row.velocidad or "",
    }


def _componente_brief(row) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "funcion": row.funcion,
        "descripcion": row.descripcion or "",
        "tipo_pieza": row.tipo_pieza,
        "codigo_original": row.codigo_original or "",
        "material": row.material or "",
        "especificacion_electrica": row.especificacion_electrica or "",
        "fallas": row.fallas or "",
        "fuente_id": row.fuente_id,
    }


def seed_catalogo(db: Session) -> None:
    for index, name in enumerate(TIPOS_MAQUINA, start=1):
        key = normalize_lookup(name)
        if not db.query(models.CatalogoTipo).filter(models.CatalogoTipo.name_key == key).first():
            db.add(models.CatalogoTipo(name=name, name_key=key, sort_order=index))
    for tipo_pieza, rows in ATRIBUTOS.items():
        for index, (name, unidad) in enumerate(rows):
            key = normalize_lookup(name)
            exists = (
                db.query(models.CatalogoAtributo)
                .filter(
                    models.CatalogoAtributo.tipo_pieza == tipo_pieza,
                    models.CatalogoAtributo.name_key == key,
                )
                .first()
            )
            if not exists:
                db.add(models.CatalogoAtributo(
                    tipo_pieza=tipo_pieza,
                    name=name,
                    name_key=key,
                    unidad=unidad or None,
                    sort_order=index,
                ))
    db.flush()
    code = part_code_key(BOSCH_CODE)
    existing = db.query(models.CatalogoVariante).filter(models.CatalogoVariante.codigo_key == code).first()
    removed = (
        db.query(models.CatalogoAuditoria)
        .filter(
            models.CatalogoAuditoria.entity == "catalogo_variante",
            models.CatalogoAuditoria.action == "baja",
            models.CatalogoAuditoria.summary.like(f"%{BOSCH_CODE}%"),
        )
        .first()
    )
    if not existing and not removed:
        _seed_bosch(db, code)
    for sample in MUESTRAS:
        _seed_muestra(db, sample)
    db.commit()


def _seed_bosch(db: Session, code: str) -> None:
    brand = db.query(models.CatalogoMarca).filter(models.CatalogoMarca.name_key == "bosch").first()
    if not brand:
        brand = models.CatalogoMarca(name="Bosch", name_key="bosch", created_at=datetime.utcnow())
        db.add(brand)
        db.flush()
    tipo = db.query(models.CatalogoTipo).filter(models.CatalogoTipo.name_key == "amoladora").first()
    if not tipo:
        return
    model = (
        db.query(models.CatalogoModelo)
        .filter(
            models.CatalogoModelo.marca_id == brand.id,
            models.CatalogoModelo.name_key == "gws 700",
        )
        .first()
    )
    if not model:
        model = models.CatalogoModelo(
            marca_id=brand.id,
            tipo_id=tipo.id,
            name="GWS 700",
            name_key="gws 700",
            created_at=datetime.utcnow(),
        )
        db.add(model)
        db.flush()
    fuente = models.CatalogoFuente(
        titulo="Bosch Professional Argentina",
        url=BOSCH_PAGE,
        clase="oficial",
        nota="Ficha de la variante 3601CA30H1. Los componentes de ese código no se copiaron.",
        consultado_en=_today(),
        created_at=datetime.utcnow(),
    )
    db.add(fuente)
    db.flush()
    variante = models.CatalogoVariante(
        modelo_id=model.id,
        codigo_fabricante=BOSCH_CODE,
        codigo_key=code,
        denominacion="0 601 3A3 0H0",
        potencia="710 W",
        velocidad="12.000 rpm",
        observaciones="Diámetro del disco 115 mm. Rosca del eje M14. Peso 1,7 kg. Interruptor bloqueable.",
        anio_aproximado=False,
        created_at=datetime.utcnow(),
    )
    db.add(variante)
    db.flush()
    for kind, titulo, url in BOSCH_DOCS:
        db.add(models.CatalogoDocumento(
            variante_id=variante.id,
            kind=kind,
            titulo=titulo,
            url=url,
            fuente_id=fuente.id,
            created_at=datetime.utcnow(),
        ))
    _audit(db, None, "catalogo_variante", variante.id, "alta", f"Bosch GWS 700 {BOSCH_CODE}", "sistema")


def _seed_muestra(db: Session, sample: dict) -> None:
    code = part_code_key(sample["codigo"])
    if not code:
        return
    if db.query(models.CatalogoVariante).filter(models.CatalogoVariante.codigo_key == code).first():
        return
    removed = (
        db.query(models.CatalogoAuditoria)
        .filter(
            models.CatalogoAuditoria.entity == "catalogo_variante",
            models.CatalogoAuditoria.action == "baja",
            models.CatalogoAuditoria.summary.like(f"%{sample['codigo']}%"),
        )
        .first()
    )
    if removed:
        return
    brand = db.query(models.CatalogoMarca).filter(models.CatalogoMarca.name_key == sample["marca_key"]).first()
    if not brand:
        brand = models.CatalogoMarca(name=sample["marca"], name_key=sample["marca_key"], created_at=datetime.utcnow())
        db.add(brand)
        db.flush()
    tipo = db.query(models.CatalogoTipo).filter(models.CatalogoTipo.name_key == sample["tipo"]).first()
    if not tipo:
        return
    model_key = normalize_lookup(sample["modelo"])
    model = (
        db.query(models.CatalogoModelo)
        .filter(models.CatalogoModelo.marca_id == brand.id, models.CatalogoModelo.name_key == model_key)
        .first()
    )
    if not model:
        model = models.CatalogoModelo(
            marca_id=brand.id,
            tipo_id=tipo.id,
            name=sample["modelo"],
            name_key=model_key,
            created_at=datetime.utcnow(),
        )
        db.add(model)
        db.flush()
    fuente = models.CatalogoFuente(
        titulo=sample["fuente_titulo"],
        url=sample["fuente_url"],
        clase="oficial",
        nota=sample["fuente_nota"],
        consultado_en=_today(),
        created_at=datetime.utcnow(),
    )
    db.add(fuente)
    db.flush()
    variante = models.CatalogoVariante(
        modelo_id=model.id,
        codigo_fabricante=sample["codigo"],
        codigo_key=code,
        denominacion=sample.get("denominacion") or None,
        tension=sample.get("tension") or None,
        frecuencia=sample.get("frecuencia") or None,
        potencia=sample.get("potencia") or None,
        velocidad=sample.get("velocidad") or None,
        observaciones=sample.get("observaciones") or None,
        anio_aproximado=False,
        created_at=datetime.utcnow(),
    )
    db.add(variante)
    db.flush()
    if sample.get("imagen"):
        db.add(models.CatalogoDocumento(
            variante_id=variante.id,
            kind="foto",
            titulo=sample["codigo"],
            url=sample["imagen"],
            fuente_id=fuente.id,
            created_at=datetime.utcnow(),
        ))
    db.add(models.CatalogoDocumento(
        variante_id=variante.id,
        kind="documento",
        titulo="Ficha publicada",
        url=sample["fuente_url"],
        fuente_id=fuente.id,
        created_at=datetime.utcnow(),
    ))
    _audit(db, None, "catalogo_variante", variante.id, "alta", f"{sample['marca']} {sample['codigo']}", "sistema")


class MarcaBody(BaseModel):
    name: str


class TipoBody(BaseModel):
    name: str


class ModeloBody(BaseModel):
    marca_id: int
    tipo_id: int
    name: str


class VarianteBody(BaseModel):
    modelo_id: int
    codigo_fabricante: Optional[str] = None
    denominacion: Optional[str] = None
    tension: Optional[str] = None
    frecuencia: Optional[str] = None
    potencia: Optional[str] = None
    velocidad: Optional[str] = None
    anio_desde: Optional[int] = None
    anio_hasta: Optional[int] = None
    anio_aproximado: bool = False
    observaciones: Optional[str] = None


class ComponenteBody(BaseModel):
    name: str
    funcion: str
    descripcion: Optional[str] = None
    tipo_pieza: str
    codigo_original: Optional[str] = None
    material: Optional[str] = None
    especificacion_electrica: Optional[str] = None
    fallas: Optional[str] = None
    fuente_id: Optional[int] = None


class CodigoBody(BaseModel):
    codigo: str
    kind: str = "alternativo"


class AplicacionBody(BaseModel):
    componente_id: int
    variante_id: int
    posicion: Optional[str] = None
    cantidad: int = 1


class AplicacionBulkBody(BaseModel):
    componente_id: int
    variante_ids: list[int] = []
    posicion: Optional[str] = None
    cantidad: int = 1


class BomVarianteBody(BaseModel):
    codigo_fabricante: Optional[str] = None
    denominacion: Optional[str] = None
    sku: Optional[str] = None
    potencia: Optional[str] = None
    tension: Optional[str] = None


class BomFilaBody(BaseModel):
    componente: str
    codigo_original: Optional[str] = None
    funcion: Optional[str] = None
    tipo_pieza: Optional[str] = None
    modelos_compatibles: list[str] = []
    posicion: Optional[str] = None
    cantidad: int = 1


class BomImportBody(BaseModel):
    marca: str
    tipo: Optional[str] = "Taladro"
    plataforma: str
    variantes: list[BomVarianteBody] = []
    filas: list[BomFilaBody] = []
    potencia_plataforma: Optional[str] = None
    observaciones: Optional[str] = None


class MedicionBody(BaseModel):
    componente_id: int
    atributo: str
    valor: str
    unidad: Optional[str] = None
    fuente_id: Optional[int] = None


class DocumentoBody(BaseModel):
    variante_id: Optional[int] = None
    componente_id: Optional[int] = None
    kind: str
    titulo: str
    url: Optional[str] = None
    fuente_id: Optional[int] = None


class ZonaBody(BaseModel):
    documento_id: int
    componente_id: Optional[int] = None
    posicion: Optional[str] = None
    x: float
    y: float
    w: float
    h: float


class CotizacionBody(BaseModel):
    componente_id: Optional[int] = None
    variante_id: Optional[int] = None
    precio: int
    moneda: str
    proveedor: str
    url: Optional[str] = None
    fecha: Optional[str] = None
    disponibilidad: Optional[str] = None
    variante_texto: Optional[str] = None
    fuente_id: Optional[int] = None


class CompatBody(BaseModel):
    origen_id: int
    equivalente_id: int
    estado: str
    evidencia: Optional[str] = None
    nota: Optional[str] = None
    fuente_id: Optional[int] = None
    fuente_titulo: Optional[str] = None
    fuente_url: Optional[str] = None
    fuente_clase: Optional[str] = None


def _estado(value: str) -> str:
    key = _clean(value)
    if key not in ESTADOS:
        raise HTTPException(status_code=400, detail="Ese estado de compatibilidad no existe")
    return key


def _clase(value: str) -> str:
    key = _clean(value) or "oficial"
    if key not in CLASES_FUENTE:
        raise HTTPException(status_code=400, detail="La fuente tiene que ser oficial, distribuidor, manual o medición")
    return key


def _guardar_codigo_variante(db, raw: str, current_id: Optional[int] = None) -> Optional[str]:
    text = _clean(raw)
    if not text:
        return None
    key = part_code_key(text)
    if not key:
        raise HTTPException(status_code=400, detail="El código de fabricante no tiene letras ni números")
    taken = db.query(models.CatalogoVariante).filter(models.CatalogoVariante.codigo_key == key).first()
    if taken and taken.id != current_id:
        raise HTTPException(status_code=400, detail="Ese código de fabricante ya está en otra variante")
    return key


def _variante_fields(db, body: VarianteBody, current_id: Optional[int] = None) -> dict:
    _one(db, models.CatalogoModelo, body.modelo_id, "Ese modelo no está")
    desde = _year(body.anio_desde, "El año desde")
    hasta = _year(body.anio_hasta, "El año hasta")
    if desde and hasta and desde > hasta:
        raise HTTPException(status_code=400, detail="El año desde no puede ser posterior al hasta")
    if body.anio_aproximado and not desde and not hasta:
        raise HTTPException(status_code=400, detail="Falta el año")
    codigo = _clean(body.codigo_fabricante)
    return {
        "modelo_id": body.modelo_id,
        "codigo_fabricante": codigo or None,
        "codigo_key": _guardar_codigo_variante(db, codigo, current_id),
        "denominacion": _clean(body.denominacion) or None,
        "tension": _clean(body.tension) or None,
        "frecuencia": _clean(body.frecuencia) or None,
        "potencia": _clean(body.potencia) or None,
        "velocidad": _clean(body.velocidad) or None,
        "anio_desde": desde,
        "anio_hasta": hasta,
        "anio_aproximado": bool(body.anio_aproximado),
        "observaciones": _clean(body.observaciones) or None,
    }


def _documentos(db, variante_id: int) -> list:
    rows = (
        db.query(models.CatalogoDocumento)
        .filter(models.CatalogoDocumento.variante_id == variante_id)
        .order_by(models.CatalogoDocumento.id.asc())
        .all()
    )
    result = []
    for row in rows:
        zones = (
            db.query(models.CatalogoZona)
            .filter(models.CatalogoZona.documento_id == row.id)
            .order_by(models.CatalogoZona.id.asc())
            .all()
        )
        result.append({
            "id": row.id,
            "kind": row.kind,
            "titulo": row.titulo,
            "url": row.url or "",
            "fuente_id": row.fuente_id,
            "zonas": [
                {
                    "id": zone.id,
                    "componente_id": zone.componente_id,
                    "posicion": zone.posicion or "",
                    "x": zone.x,
                    "y": zone.y,
                    "w": zone.w,
                    "h": zone.h,
                }
                for zone in zones
            ],
        })
    return result


def _aplicaciones(db, variante_id: int) -> list:
    rows = (
        db.query(models.CatalogoAplicacion)
        .filter(models.CatalogoAplicacion.variante_id == variante_id)
        .order_by(models.CatalogoAplicacion.posicion.asc(), models.CatalogoAplicacion.id.asc())
        .all()
    )
    result = []
    for row in rows:
        part = db.query(models.CatalogoComponente).filter(models.CatalogoComponente.id == row.componente_id).first()
        if not part:
            continue
        result.append({
            **_componente_brief(part),
            "aplicacion_id": row.id,
            "posicion": row.posicion or "",
            "cantidad": row.cantidad,
        })
    return result


def _variante_public(db, row) -> dict:
    modelo = _one(db, models.CatalogoModelo, row.modelo_id, "Ese modelo no está")
    apps = _aplicaciones(db, row.id)
    aviso = ""
    despiece_url = ""
    marca = db.query(models.CatalogoMarca).filter(models.CatalogoMarca.id == modelo.marca_id).first()
    if not apps and marca and _is_bosch(marca.name):
        aviso = "El despiece de este código está en el buscador oficial de Bosch y todavía no se copió."
        despiece_url = BOSCH_FINDER
    elif not apps and marca and marca_fuente(marca.name):
        aviso = "La ficha oficial no trae la lista de componentes."
    elif not apps:
        aviso = "No hay componentes cargados."
    quotes = (
        db.query(models.CatalogoCotizacion)
        .filter(models.CatalogoCotizacion.variante_id == row.id)
        .order_by(models.CatalogoCotizacion.id.desc())
        .all()
    )
    return {
        **_variante_brief(row),
        "modelo": _modelo_public(db, modelo),
        "frecuencia": row.frecuencia or "",
        "anio_desde": row.anio_desde,
        "anio_hasta": row.anio_hasta,
        "anio_aproximado": bool(row.anio_aproximado),
        "observaciones": row.observaciones or "",
        "aviso": aviso,
        "despiece_url": despiece_url,
        "documentos": _documentos(db, row.id),
        "componentes": apps,
        "cotizaciones": [_cotizacion_public(item) for item in quotes],
    }


def _cotizacion_public(row) -> dict:
    return {
        "id": row.id,
        "componente_id": row.componente_id,
        "variante_id": row.variante_id,
        "precio": row.precio,
        "moneda": row.moneda,
        "proveedor": row.proveedor,
        "url": row.url or "",
        "fecha": row.fecha or "",
        "disponibilidad": row.disponibilidad or "",
        "variante_texto": row.variante_texto or "",
        "fuente_id": row.fuente_id,
    }


def _compat_public(db, row) -> dict:
    origen = db.query(models.CatalogoComponente).filter(models.CatalogoComponente.id == row.origen_id).first()
    equivalente = db.query(models.CatalogoComponente).filter(models.CatalogoComponente.id == row.equivalente_id).first()
    fuente = db.query(models.CatalogoFuente).filter(models.CatalogoFuente.id == row.fuente_id).first() if row.fuente_id else None
    history = (
        db.query(models.CatalogoValidacion)
        .filter(models.CatalogoValidacion.compatibilidad_id == row.id)
        .order_by(models.CatalogoValidacion.id.asc())
        .all()
    )
    return {
        "id": row.id,
        "origen_id": row.origen_id,
        "origen": origen.name if origen else "",
        "origen_codigo": origen.codigo_original or "" if origen else "",
        "equivalente_id": row.equivalente_id,
        "equivalente": equivalente.name if equivalente else "",
        "equivalente_codigo": equivalente.codigo_original or "" if equivalente else "",
        "estado": row.estado,
        "estado_label": ESTADOS.get(row.estado, row.estado),
        "confirmada": row.estado in CONFIRMADAS,
        "evidencia": row.evidencia or "",
        "nota": row.nota or "",
        "fuente": _fuente_public(fuente),
        "user_name": row.user_name or "",
        "verificado_en": row.verificado_en or "",
        "validaciones": [
            {
                "estado": item.estado,
                "estado_label": ESTADOS.get(item.estado, item.estado),
                "evidencia": item.evidencia or "",
                "nota": item.nota or "",
                "user_name": item.user_name or "",
                "created_at": item.created_at.isoformat() if item.created_at else None,
            }
            for item in history
        ],
    }


def _resolver_fuente(db, body: CompatBody) -> Optional[int]:
    if body.fuente_id:
        _one(db, models.CatalogoFuente, body.fuente_id, "Esa fuente no está")
        return body.fuente_id
    titulo = _clean(body.fuente_titulo)
    url = _clean(body.fuente_url)
    if not titulo and not url:
        return None
    if url:
        found = db.query(models.CatalogoFuente).filter(models.CatalogoFuente.url == url).first()
        if found:
            return found.id
    if not titulo:
        raise HTTPException(status_code=400, detail="La fuente tiene que tener un nombre")
    row = models.CatalogoFuente(
        titulo=titulo,
        url=url or None,
        clase=_clase(body.fuente_clase or "manual"),
        consultado_en=_today(),
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    return row.id


def _exigir_evidencia(estado: str, evidencia: str, fuente_id: Optional[int]) -> None:
    if estado != "pendiente" and not evidencia:
        raise HTTPException(status_code=400, detail="Falta la evidencia")
    if estado in CONFIRMADAS and not fuente_id:
        raise HTTPException(status_code=400, detail="Una equivalencia confirmada tiene que tener fuente")


def _anotar_validacion(db, row, user_id, user_name) -> None:
    db.add(models.CatalogoValidacion(
        compatibilidad_id=row.id,
        estado=row.estado,
        evidencia=row.evidencia,
        nota=row.nota,
        user_id=user_id,
        user_name=user_name,
        created_at=datetime.utcnow(),
    ))


@router.get("/brands")
def listar_marcas(db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    rows = db.query(models.CatalogoMarca).order_by(models.CatalogoMarca.name.asc()).all()
    return [_marca_public(row) for row in rows]


@router.get("/types")
def listar_tipos(db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    rows = db.query(models.CatalogoTipo).order_by(models.CatalogoTipo.sort_order.asc(), models.CatalogoTipo.name.asc()).all()
    return [_tipo_public(row) for row in rows]


@router.get("/machines")
def listar_modelos(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    marca_id: Optional[int] = None,
    tipo_id: Optional[int] = None,
):
    query = db.query(models.CatalogoModelo)
    if marca_id:
        query = query.filter(models.CatalogoModelo.marca_id == marca_id)
    if tipo_id:
        query = query.filter(models.CatalogoModelo.tipo_id == tipo_id)
    return [_modelo_public(db, row) for row in query.order_by(models.CatalogoModelo.name.asc()).all()]


@router.get("/machines/{modelo_id}")
def obtener_modelo(
    modelo_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    row = _one(db, models.CatalogoModelo, modelo_id, "Ese modelo no está")
    variantes = (
        db.query(models.CatalogoVariante)
        .filter(models.CatalogoVariante.modelo_id == row.id)
        .order_by(models.CatalogoVariante.codigo_fabricante.asc())
        .all()
    )
    payload = _modelo_public(db, row)
    payload["variantes"] = [_variante_brief(item) for item in variantes]
    return payload


@router.get("/machines/{modelo_id}/variants")
def listar_variantes(
    modelo_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    _one(db, models.CatalogoModelo, modelo_id, "Ese modelo no está")
    rows = (
        db.query(models.CatalogoVariante)
        .filter(models.CatalogoVariante.modelo_id == modelo_id)
        .order_by(models.CatalogoVariante.id.asc())
        .all()
    )
    return [_variante_brief(row) for row in rows]


@router.get("/machines/{modelo_id}/components")
def componentes_del_modelo(
    modelo_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    _one(db, models.CatalogoModelo, modelo_id, "Ese modelo no está")
    variantes = db.query(models.CatalogoVariante).filter(models.CatalogoVariante.modelo_id == modelo_id).all()
    result = []
    for variante in variantes:
        for app in _aplicaciones(db, variante.id):
            result.append({**app, "variante_id": variante.id, "codigo_fabricante": variante.codigo_fabricante or ""})
    return result


@router.get("/variants/{variante_id}")
def obtener_variante(
    variante_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    row = _one(db, models.CatalogoVariante, variante_id, "Esa variante no está")
    return _variante_public(db, row)


@router.get("/variants/{variante_id}/propuesta")
def propuesta_bosch(
    variante_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    row = _one(db, models.CatalogoVariante, variante_id, "Esa variante no está")
    modelo = _one(db, models.CatalogoModelo, row.modelo_id, "Ese modelo no está")
    marca = _one(db, models.CatalogoMarca, modelo.marca_id, "Esa marca no está")
    try:
        found = proponer_ficha(marca.name, modelo.name, row.codigo_fabricante or "")
    except httpx.HTTPError:
        raise HTTPException(status_code=400, detail="No se pudo leer la ficha oficial. No se completó ningún dato.")
    if found.get("error"):
        raise HTTPException(status_code=400, detail=found["error"])
    return found


@router.get("/components/{componente_id}")
def obtener_componente(
    componente_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    return _parte_publica(db, componente_id)


@router.get("/parts/{parte_id}")
def obtener_parte(
    parte_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    return _parte_publica(db, parte_id)


def _parte_publica(db, parte_id: int) -> dict:
    row = _one(db, models.CatalogoComponente, parte_id, "Esa pieza no está")
    codes = db.query(models.CatalogoCodigo).filter(models.CatalogoCodigo.componente_id == row.id).all()
    measures = db.query(models.CatalogoMedicion).filter(models.CatalogoMedicion.componente_id == row.id).all()
    apps = db.query(models.CatalogoAplicacion).filter(models.CatalogoAplicacion.componente_id == row.id).all()
    usos = []
    for app in apps:
        variante = db.query(models.CatalogoVariante).filter(models.CatalogoVariante.id == app.variante_id).first()
        if not variante:
            continue
        modelo = db.query(models.CatalogoModelo).filter(models.CatalogoModelo.id == variante.modelo_id).first()
        usos.append({
            "aplicacion_id": app.id,
            "variante_id": variante.id,
            "posicion": app.posicion or "",
            "cantidad": app.cantidad,
            "codigo_fabricante": variante.codigo_fabricante or "",
            "modelo": _modelo_public(db, modelo) if modelo else None,
        })
    compat = (
        db.query(models.CatalogoCompatibilidad)
        .filter(
            (models.CatalogoCompatibilidad.origen_id == row.id)
            | (models.CatalogoCompatibilidad.equivalente_id == row.id)
        )
        .order_by(models.CatalogoCompatibilidad.id.desc())
        .all()
    )
    fuente = db.query(models.CatalogoFuente).filter(models.CatalogoFuente.id == row.fuente_id).first() if row.fuente_id else None
    payload = _componente_brief(row)
    payload["fuente"] = _fuente_public(fuente)
    payload["codigos"] = [{"id": item.id, "codigo": item.codigo, "kind": item.kind} for item in codes]
    payload["mediciones"] = [
        {"id": item.id, "atributo": item.atributo, "valor": item.valor, "unidad": item.unidad or "", "fuente_id": item.fuente_id}
        for item in measures
    ]
    payload["usos"] = usos
    payload["compatibilidades"] = [_compat_public(db, item) for item in compat]
    return payload


@router.get("/parts/{parte_id}/compatibilities")
def compatibilidades_de_parte(
    parte_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    _one(db, models.CatalogoComponente, parte_id, "Esa pieza no está")
    rows = (
        db.query(models.CatalogoCompatibilidad)
        .filter(
            (models.CatalogoCompatibilidad.origen_id == parte_id)
            | (models.CatalogoCompatibilidad.equivalente_id == parte_id)
        )
        .order_by(models.CatalogoCompatibilidad.id.desc())
        .all()
    )
    return [_compat_public(db, row) for row in rows]


@router.get("/attributes")
def listar_atributos(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    tipo_pieza: str = "",
):
    query = db.query(models.CatalogoAtributo)
    key = normalize_lookup(tipo_pieza)
    if key:
        query = query.filter(models.CatalogoAtributo.tipo_pieza == key)
    rows = query.order_by(models.CatalogoAtributo.sort_order.asc()).all()
    return [
        {"id": row.id, "tipo_pieza": row.tipo_pieza, "name": row.name, "unidad": row.unidad or ""}
        for row in rows
    ]


@router.get("/search")
def buscar(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    q: str = "",
    codigo: str = "",
    marca: str = "",
    modelo: str = "",
    nombre: str = "",
    posicion: str = "",
    medicion: str = "",
    tipo_pieza: str = "",
):
    text = normalize_lookup(q)
    code = part_code_key(codigo or (q if len(part_code_key(q)) >= 5 and part_code_key(q) == "".join(ch for ch in q.upper() if ch.isalnum()) else ""))
    if not any(_clean(item) for item in (q, codigo, marca, modelo, nombre, posicion, medicion, tipo_pieza)):
        raise HTTPException(status_code=400, detail="Escribí qué buscar")
    marcas = []
    if text or _clean(marca):
        needle = normalize_lookup(marca) or text
        marcas = [
            _marca_public(row)
            for row in db.query(models.CatalogoMarca).all()
            if needle and needle in row.name_key
        ][:40]
    modelos = []
    modelo_needle = normalize_lookup(modelo) or text
    if modelo_needle or _clean(marca):
        brand_ids = {row.id for row in db.query(models.CatalogoMarca).all() if not _clean(marca) or normalize_lookup(marca) in row.name_key}
        for row in db.query(models.CatalogoModelo).all():
            if row.marca_id not in brand_ids:
                continue
            public = _modelo_public(db, row)
            haystack = f"{row.name_key} {normalize_lookup(public['marca'])}"
            if modelo_needle and modelo_needle not in haystack:
                continue
            if not modelo_needle and text and text not in haystack:
                continue
            modelos.append(public)
            if len(modelos) >= 40:
                break
    partes = []
    name_needle = normalize_lookup(nombre) or text
    type_needle = normalize_lookup(tipo_pieza)
    for row in db.query(models.CatalogoComponente).all():
        code_match = bool(code) and (row.codigo_key == code or _codigo_alterno(db, row.id, code))
        name_match = bool(name_needle) and (name_needle in row.name_key or name_needle in normalize_lookup(row.funcion) or name_needle in normalize_lookup(row.codigo_original))
        type_match = bool(type_needle) and type_needle == normalize_lookup(row.tipo_pieza)
        measure_match = bool(_clean(medicion)) and _medicion_coincide(db, row.id, medicion)
        if code and not (code_match or name_match or type_match or measure_match):
            if not code_match:
                continue
        elif code_match or name_match or type_match or measure_match:
            pass
        elif text and (text in row.name_key or text in normalize_lookup(row.codigo_original) or text in normalize_lookup(row.tipo_pieza)):
            pass
        else:
            continue
        partes.append(_componente_brief(row))
        if len(partes) >= 40:
            break
    variantes = []
    pos_needle = _clean(posicion)
    if code or pos_needle or text:
        seen = set()
        for row in db.query(models.CatalogoVariante).all():
            hit = bool(code) and row.codigo_key == code
            if pos_needle or (text and not hit):
                for app in _aplicaciones(db, row.id):
                    if pos_needle and pos_needle.lower() == (app["posicion"] or "").lower():
                        hit = True
                    if text and text in normalize_lookup(app["name"]):
                        hit = True
            if text and text in normalize_lookup(row.codigo_fabricante or ""):
                hit = True
            if text and not hit:
                parent = db.query(models.CatalogoModelo).filter(models.CatalogoModelo.id == row.modelo_id).first()
                if parent and text in f"{parent.name_key} {normalize_lookup(_modelo_public(db, parent)['marca'])}":
                    hit = True
            if hit and row.id not in seen:
                seen.add(row.id)
                variantes.append(_variante_brief(row))
            if len(variantes) >= 40:
                break
    return {"marcas": marcas, "modelos": modelos, "variantes": variantes, "componentes": partes}


def _codigo_alterno(db, componente_id: int, code: str) -> bool:
    return (
        db.query(models.CatalogoCodigo)
        .filter(models.CatalogoCodigo.componente_id == componente_id, models.CatalogoCodigo.codigo_key == code)
        .first()
        is not None
    )


def _medicion_coincide(db, componente_id: int, medicion: str) -> bool:
    needle = normalize_lookup(medicion)
    if not needle:
        return False
    rows = db.query(models.CatalogoMedicion).filter(models.CatalogoMedicion.componente_id == componente_id).all()
    return any(needle in normalize_lookup(row.atributo) or needle in normalize_lookup(row.valor) for row in rows)


def _valores(db, componente_id: int) -> dict:
    rows = db.query(models.CatalogoMedicion).filter(models.CatalogoMedicion.componente_id == componente_id).all()
    found = {}
    for row in rows:
        found[normalize_lookup(row.atributo)] = row.valor
    return found


@router.get("/compatibility/compare")
def comparar(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    origen_id: int = Query(...),
):
    origen = _one(db, models.CatalogoComponente, origen_id, "Esa pieza no está")
    tipo = normalize_lookup(origen.tipo_pieza)
    plantilla = [
        row.name
        for row in db.query(models.CatalogoAtributo).filter(models.CatalogoAtributo.tipo_pieza == tipo).all()
    ]
    propios = _valores(db, origen.id)
    sin_medir = [name for name in plantilla if normalize_lookup(name) not in propios]
    otros = (
        db.query(models.CatalogoComponente)
        .filter(models.CatalogoComponente.tipo_pieza == origen.tipo_pieza, models.CatalogoComponente.id != origen.id)
        .all()
    )
    candidatos = []
    for otro in otros:
        ajenos = _valores(db, otro.id)
        claves = set(propios) | set(ajenos)
        coinciden = []
        difieren = []
        faltan = []
        for clave in sorted(claves):
            tiene_origen = clave in propios
            tiene_otro = clave in ajenos
            if tiene_origen and tiene_otro:
                if normalize_lookup(propios[clave]) == normalize_lookup(ajenos[clave]):
                    coinciden.append(propios[clave] and clave)
                    label = next((name for name in plantilla if normalize_lookup(name) == clave), clave)
                    coinciden[-1] = label
                else:
                    label = next((name for name in plantilla if normalize_lookup(name) == clave), clave)
                    difieren.append({"atributo": label, "origen": propios[clave], "otro": ajenos[clave]})
            else:
                label = next((name for name in plantilla if normalize_lookup(name) == clave), clave)
                faltan.append({
                    "atributo": label,
                    "origen": propios.get(clave, ""),
                    "otro": ajenos.get(clave, ""),
                })
        candidatos.append({
            "componente": _componente_brief(otro),
            "coinciden": coinciden,
            "difieren": difieren,
            "faltan": faltan,
        })
    return {
        "origen": _componente_brief(origen),
        "tipo_pieza": origen.tipo_pieza,
        "sin_medir": sin_medir,
        "aviso": "La comparación no confirma una equivalencia.",
        "candidatos": candidatos,
    }


@router.get("/compatibility/search")
def buscar_compatibilidades(
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
    q: str = "",
    estado: str = "",
    tipo_pieza: str = "",
    origen_id: Optional[int] = None,
):
    rows = db.query(models.CatalogoCompatibilidad).order_by(models.CatalogoCompatibilidad.id.desc()).all()
    estado_key = _clean(estado)
    if estado_key and estado_key not in ESTADOS:
        raise HTTPException(status_code=400, detail="Ese estado de compatibilidad no existe")
    needle = normalize_lookup(q)
    tipo = normalize_lookup(tipo_pieza)
    found = []
    for row in rows:
        if estado_key and row.estado != estado_key:
            continue
        if origen_id and row.origen_id != origen_id and row.equivalente_id != origen_id:
            continue
        origen = db.query(models.CatalogoComponente).filter(models.CatalogoComponente.id == row.origen_id).first()
        equivalente = db.query(models.CatalogoComponente).filter(models.CatalogoComponente.id == row.equivalente_id).first()
        if tipo and origen and equivalente:
            if normalize_lookup(origen.tipo_pieza) != tipo and normalize_lookup(equivalente.tipo_pieza) != tipo:
                continue
        if needle:
            blob = " ".join(filter(None, [
                origen.name if origen else "",
                origen.codigo_original if origen else "",
                equivalente.name if equivalente else "",
                equivalente.codigo_original if equivalente else "",
                row.evidencia or "",
                ESTADOS.get(row.estado, ""),
            ]))
            if needle not in normalize_lookup(blob):
                continue
        found.append(_compat_public(db, row))
        if len(found) >= 40:
            break
    return found


@router.post("/brands")
def crear_marca(body: MarcaBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    name = _clean(body.name)
    if not name:
        raise HTTPException(status_code=400, detail="Falta el nombre de la marca")
    key = normalize_lookup(name)
    if db.query(models.CatalogoMarca).filter(models.CatalogoMarca.name_key == key).first():
        raise HTTPException(status_code=400, detail="Esa marca ya está")
    row = models.CatalogoMarca(name=name, name_key=key, created_at=datetime.utcnow())
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_marca", row.id, "alta", name)
    db.commit()
    db.refresh(row)
    return _marca_public(row)


@router.put("/brands/{marca_id}")
def editar_marca(marca_id: int, body: MarcaBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoMarca, marca_id, "Esa marca no está")
    name = _clean(body.name)
    if not name:
        raise HTTPException(status_code=400, detail="Falta el nombre de la marca")
    key = normalize_lookup(name)
    taken = db.query(models.CatalogoMarca).filter(models.CatalogoMarca.name_key == key, models.CatalogoMarca.id != row.id).first()
    if taken:
        raise HTTPException(status_code=400, detail="Esa marca ya está")
    row.name = name
    row.name_key = key
    _audit(db, current_user, "catalogo_marca", row.id, "cambio", name)
    db.commit()
    return _marca_public(row)


@router.delete("/brands/{marca_id}")
def borrar_marca(marca_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoMarca, marca_id, "Esa marca no está")
    if db.query(models.CatalogoModelo).filter(models.CatalogoModelo.marca_id == row.id).first():
        raise HTTPException(status_code=400, detail="Esta marca tiene modelos")
    _audit(db, current_user, "catalogo_marca", row.id, "baja", row.name)
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/types")
def crear_tipo(body: TipoBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    name = _clean(body.name)
    if not name:
        raise HTTPException(status_code=400, detail="Falta el tipo de máquina")
    key = normalize_lookup(name)
    if db.query(models.CatalogoTipo).filter(models.CatalogoTipo.name_key == key).first():
        raise HTTPException(status_code=400, detail="Ese tipo ya está")
    last = db.query(models.CatalogoTipo).order_by(models.CatalogoTipo.sort_order.desc()).first()
    row = models.CatalogoTipo(name=name, name_key=key, sort_order=(last.sort_order + 1) if last else 1)
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_tipo", row.id, "alta", name)
    db.commit()
    db.refresh(row)
    return _tipo_public(row)


@router.put("/types/{tipo_id}")
def editar_tipo(tipo_id: int, body: TipoBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoTipo, tipo_id, "Ese tipo no está")
    name = _clean(body.name)
    if not name:
        raise HTTPException(status_code=400, detail="Falta el tipo de máquina")
    key = normalize_lookup(name)
    taken = db.query(models.CatalogoTipo).filter(models.CatalogoTipo.name_key == key, models.CatalogoTipo.id != row.id).first()
    if taken:
        raise HTTPException(status_code=400, detail="Ese tipo ya está")
    row.name = name
    row.name_key = key
    _audit(db, current_user, "catalogo_tipo", row.id, "cambio", name)
    db.commit()
    return _tipo_public(row)


@router.delete("/types/{tipo_id}")
def borrar_tipo(tipo_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoTipo, tipo_id, "Ese tipo no está")
    if db.query(models.CatalogoModelo).filter(models.CatalogoModelo.tipo_id == row.id).first():
        raise HTTPException(status_code=400, detail="Este tipo tiene modelos")
    _audit(db, current_user, "catalogo_tipo", row.id, "baja", row.name)
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/machines")
def crear_modelo(body: ModeloBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    name = _clean(body.name)
    if not name:
        raise HTTPException(status_code=400, detail="Falta el nombre del modelo")
    _one(db, models.CatalogoMarca, body.marca_id, "Esa marca no está")
    _one(db, models.CatalogoTipo, body.tipo_id, "Ese tipo no está")
    key = normalize_lookup(name)
    taken = (
        db.query(models.CatalogoModelo)
        .filter(models.CatalogoModelo.marca_id == body.marca_id, models.CatalogoModelo.name_key == key)
        .first()
    )
    if taken:
        raise HTTPException(status_code=400, detail="Ese modelo ya está en la marca")
    row = models.CatalogoModelo(
        marca_id=body.marca_id,
        tipo_id=body.tipo_id,
        name=name,
        name_key=key,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_modelo", row.id, "alta", name)
    db.commit()
    return _modelo_public(db, row)


@router.put("/machines/{modelo_id}")
def editar_modelo(modelo_id: int, body: ModeloBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoModelo, modelo_id, "Ese modelo no está")
    name = _clean(body.name)
    if not name:
        raise HTTPException(status_code=400, detail="Falta el nombre del modelo")
    _one(db, models.CatalogoMarca, body.marca_id, "Esa marca no está")
    _one(db, models.CatalogoTipo, body.tipo_id, "Ese tipo no está")
    key = normalize_lookup(name)
    taken = (
        db.query(models.CatalogoModelo)
        .filter(
            models.CatalogoModelo.marca_id == body.marca_id,
            models.CatalogoModelo.name_key == key,
            models.CatalogoModelo.id != row.id,
        )
        .first()
    )
    if taken:
        raise HTTPException(status_code=400, detail="Ese modelo ya está en la marca")
    row.marca_id = body.marca_id
    row.tipo_id = body.tipo_id
    row.name = name
    row.name_key = key
    _audit(db, current_user, "catalogo_modelo", row.id, "cambio", name)
    db.commit()
    return _modelo_public(db, row)


@router.delete("/machines/{modelo_id}")
def borrar_modelo(modelo_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoModelo, modelo_id, "Ese modelo no está")
    if db.query(models.CatalogoVariante).filter(models.CatalogoVariante.modelo_id == row.id).first():
        raise HTTPException(status_code=400, detail="Este modelo tiene variantes")
    _audit(db, current_user, "catalogo_modelo", row.id, "baja", row.name)
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/variants")
def crear_variante(body: VarianteBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    fields = _variante_fields(db, body)
    row = models.CatalogoVariante(**fields, created_at=datetime.utcnow())
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_variante", row.id, "alta", row.codigo_fabricante or row.denominacion or str(row.id))
    db.commit()
    return _variante_public(db, row)


@router.put("/variants/{variante_id}")
def editar_variante(
    variante_id: int,
    body: VarianteBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    row = _one(db, models.CatalogoVariante, variante_id, "Esa variante no está")
    fields = _variante_fields(db, body, row.id)
    for key, value in fields.items():
        setattr(row, key, value)
    _audit(db, current_user, "catalogo_variante", row.id, "cambio", row.codigo_fabricante or "")
    db.commit()
    return _variante_public(db, row)


@router.delete("/variants/{variante_id}")
def borrar_variante(variante_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoVariante, variante_id, "Esa variante no está")
    if db.query(models.CatalogoAplicacion).filter(models.CatalogoAplicacion.variante_id == row.id).first():
        raise HTTPException(status_code=400, detail="Esta variante tiene componentes")
    summary = row.codigo_fabricante or row.denominacion or str(row.id)
    for doc in db.query(models.CatalogoDocumento).filter(models.CatalogoDocumento.variante_id == row.id).all():
        db.query(models.CatalogoZona).filter(models.CatalogoZona.documento_id == doc.id).delete(synchronize_session=False)
        db.delete(doc)
    db.query(models.CatalogoCotizacion).filter(models.CatalogoCotizacion.variante_id == row.id).delete(synchronize_session=False)
    _audit(db, current_user, "catalogo_variante", row.id, "baja", summary)
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/components")
def crear_componente(body: ComponenteBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row, created = _find_or_create_componente(db, body)
    if created:
        _audit(db, current_user, "catalogo_componente", row.id, "alta", row.name)
    db.commit()
    return _parte_publica(db, row.id)


def _nuevo_componente(db, body: ComponenteBody) -> models.CatalogoComponente:
    name = _clean(body.name)
    funcion = _clean(body.funcion)
    tipo = normalize_lookup(body.tipo_pieza)
    if not name or not funcion or not tipo:
        raise HTTPException(status_code=400, detail="Faltan el nombre, la función o el tipo de pieza")
    if body.fuente_id:
        _one(db, models.CatalogoFuente, body.fuente_id, "Esa fuente no está")
    codigo = _clean(body.codigo_original)
    return models.CatalogoComponente(
        name=name,
        name_key=normalize_lookup(name),
        funcion=funcion,
        descripcion=_clean(body.descripcion) or None,
        tipo_pieza=tipo,
        codigo_original=codigo or None,
        codigo_key=part_code_key(codigo) or None,
        material=_clean(body.material) or None,
        especificacion_electrica=_clean(body.especificacion_electrica) or None,
        fallas=_clean(body.fallas) or None,
        fuente_id=body.fuente_id,
        created_at=datetime.utcnow(),
    )


def _find_or_create_componente(db, body: ComponenteBody) -> tuple[models.CatalogoComponente, bool]:
    codigo = _clean(body.codigo_original)
    key = part_code_key(codigo)
    if key:
        existing = (
            db.query(models.CatalogoComponente)
            .filter(models.CatalogoComponente.codigo_key == key)
            .first()
        )
        if existing:
            return existing, False
    row = _nuevo_componente(db, body)
    db.add(row)
    db.flush()
    return row, True


def _ensure_aplicacion(db, componente_id: int, variante_id: int, posicion: Optional[str], cantidad: int):
    pos = _clean(posicion) or None
    qty = cantidad if cantidad and cantidad >= 1 else 1
    taken = (
        db.query(models.CatalogoAplicacion)
        .filter(
            models.CatalogoAplicacion.componente_id == componente_id,
            models.CatalogoAplicacion.variante_id == variante_id,
            models.CatalogoAplicacion.posicion == pos,
        )
        .first()
    )
    if taken:
        return taken, False
    row = models.CatalogoAplicacion(
        componente_id=componente_id,
        variante_id=variante_id,
        posicion=pos,
        cantidad=qty,
    )
    db.add(row)
    db.flush()
    return row, True


def _ensure_marca(db, name: str) -> models.CatalogoMarca:
    label = _clean(name)
    key = normalize_lookup(label)
    if not key:
        raise HTTPException(status_code=400, detail="Falta la marca")
    row = db.query(models.CatalogoMarca).filter(models.CatalogoMarca.name_key == key).first()
    if row:
        return row
    row = models.CatalogoMarca(name=label, name_key=key, created_at=datetime.utcnow())
    db.add(row)
    db.flush()
    return row


def _ensure_tipo(db, name: str) -> models.CatalogoTipo:
    label = _clean(name) or "Taladro"
    key = normalize_lookup(label)
    row = db.query(models.CatalogoTipo).filter(models.CatalogoTipo.name_key == key).first()
    if row:
        return row
    last = db.query(models.CatalogoTipo).order_by(models.CatalogoTipo.sort_order.desc()).first()
    row = models.CatalogoTipo(name=label, name_key=key, sort_order=(last.sort_order + 1) if last else 1)
    db.add(row)
    db.flush()
    return row


def _ensure_modelo(db, marca_id: int, tipo_id: int, name: str) -> models.CatalogoModelo:
    label = _clean(name)
    key = normalize_lookup(label)
    if not key:
        raise HTTPException(status_code=400, detail="Falta el nombre de la plataforma")
    row = (
        db.query(models.CatalogoModelo)
        .filter(models.CatalogoModelo.marca_id == marca_id, models.CatalogoModelo.name_key == key)
        .first()
    )
    if row:
        return row
    row = models.CatalogoModelo(
        marca_id=marca_id,
        tipo_id=tipo_id,
        name=label,
        name_key=key,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    return row


def _ensure_variante_bom(db, modelo_id: int, item: BomVarianteBody, potencia: Optional[str], observaciones: Optional[str]):
    codigo = _clean(item.codigo_fabricante) or _clean(item.denominacion)
    denom = _clean(item.denominacion) or codigo
    key = part_code_key(codigo) if codigo else None
    row = None
    if key:
        row = db.query(models.CatalogoVariante).filter(models.CatalogoVariante.codigo_key == key).first()
    if not row and denom:
        row = (
            db.query(models.CatalogoVariante)
            .filter(
                models.CatalogoVariante.modelo_id == modelo_id,
                models.CatalogoVariante.denominacion == denom,
            )
            .first()
        )
    notes = []
    if _clean(item.sku):
        notes.append(f"SKU {_clean(item.sku)}")
    if _clean(observaciones):
        notes.append(_clean(observaciones))
    if row:
        return row, False
    body = VarianteBody(
        modelo_id=modelo_id,
        codigo_fabricante=codigo or None,
        denominacion=denom or None,
        potencia=_clean(item.potencia) or _clean(potencia) or None,
        tension=_clean(item.tension) or None,
        observaciones=" · ".join(notes) or None,
    )
    fields = _variante_fields(db, body)
    row = models.CatalogoVariante(**fields, created_at=datetime.utcnow())
    db.add(row)
    db.flush()
    return row, True


def _guess_tipo_pieza(name: str, explicit: Optional[str]) -> str:
    if _clean(explicit):
        return normalize_lookup(explicit)
    text = normalize_lookup(name)
    for key in ("inducido", "rotor", "estator", "campo", "rodamiento", "interruptor", "switch", "carbon"):
        if key in text:
            if key in ("rotor",):
                return "inducido"
            if key == "campo":
                return "estator"
            if key == "switch":
                return "interruptor"
            return key
    return "otro"


@router.put("/components/{componente_id}")
def editar_componente(
    componente_id: int,
    body: ComponenteBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    row = _one(db, models.CatalogoComponente, componente_id, "Esa pieza no está")
    fresh = _nuevo_componente(db, body)
    for field in (
        "name", "name_key", "funcion", "descripcion", "tipo_pieza", "codigo_original",
        "codigo_key", "material", "especificacion_electrica", "fallas", "fuente_id",
    ):
        setattr(row, field, getattr(fresh, field))
    _audit(db, current_user, "catalogo_componente", row.id, "cambio", row.name)
    db.commit()
    return _parte_publica(db, row.id)


@router.delete("/components/{componente_id}")
def borrar_componente(componente_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoComponente, componente_id, "Esa pieza no está")
    if db.query(models.CatalogoAplicacion).filter(models.CatalogoAplicacion.componente_id == row.id).first():
        raise HTTPException(status_code=400, detail="Esta pieza está usada en una variante")
    if (
        db.query(models.CatalogoCompatibilidad)
        .filter(
            (models.CatalogoCompatibilidad.origen_id == row.id)
            | (models.CatalogoCompatibilidad.equivalente_id == row.id)
        )
        .first()
    ):
        raise HTTPException(status_code=400, detail="Esta pieza está usada en una equivalencia")
    db.query(models.CatalogoCodigo).filter(models.CatalogoCodigo.componente_id == row.id).delete(synchronize_session=False)
    db.query(models.CatalogoMedicion).filter(models.CatalogoMedicion.componente_id == row.id).delete(synchronize_session=False)
    db.query(models.CatalogoCotizacion).filter(models.CatalogoCotizacion.componente_id == row.id).delete(synchronize_session=False)
    _audit(db, current_user, "catalogo_componente", row.id, "baja", f"{row.name} {row.codigo_original or ''}".strip())
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/components/{componente_id}/codes")
def agregar_codigo(
    componente_id: int,
    body: CodigoBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    _one(db, models.CatalogoComponente, componente_id, "Esa pieza no está")
    codigo = _clean(body.codigo)
    key = part_code_key(codigo)
    if not key:
        raise HTTPException(status_code=400, detail="Falta el código")
    kind = _clean(body.kind) or "alternativo"
    if kind not in ("original", "alternativo"):
        raise HTTPException(status_code=400, detail="El código es original o alternativo")
    row = models.CatalogoCodigo(componente_id=componente_id, codigo=codigo, codigo_key=key, kind=kind)
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_codigo", row.id, "alta", codigo)
    db.commit()
    return {"id": row.id, "codigo": row.codigo, "kind": row.kind}


@router.delete("/codes/{codigo_id}")
def borrar_codigo(codigo_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoCodigo, codigo_id, "Ese código no está")
    _audit(db, current_user, "catalogo_codigo", row.id, "baja", row.codigo)
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/applications")
def crear_aplicacion(body: AplicacionBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    _one(db, models.CatalogoComponente, body.componente_id, "Esa pieza no está")
    _one(db, models.CatalogoVariante, body.variante_id, "Esa variante no está")
    if body.cantidad < 1:
        raise HTTPException(status_code=400, detail="La cantidad tiene que ser al menos uno")
    row, created = _ensure_aplicacion(db, body.componente_id, body.variante_id, body.posicion, body.cantidad)
    if not created:
        raise HTTPException(status_code=400, detail="Esa pieza ya está en esta variante")
    _audit(db, current_user, "catalogo_aplicacion", row.id, "alta", _clean(body.posicion) or str(body.componente_id))
    db.commit()
    db.refresh(row)
    return {"id": row.id, "posicion": row.posicion or "", "cantidad": row.cantidad}


@router.post("/applications/bulk")
def crear_aplicaciones_bulk(
    body: AplicacionBulkBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    _one(db, models.CatalogoComponente, body.componente_id, "Esa pieza no está")
    if not body.variante_ids:
        raise HTTPException(status_code=400, detail="Indicá al menos una variante")
    if body.cantidad < 1:
        raise HTTPException(status_code=400, detail="La cantidad tiene que ser al menos uno")
    created = []
    skipped = []
    for variante_id in body.variante_ids:
        _one(db, models.CatalogoVariante, variante_id, "Esa variante no está")
        row, was_new = _ensure_aplicacion(db, body.componente_id, variante_id, body.posicion, body.cantidad)
        if was_new:
            created.append({"id": row.id, "variante_id": variante_id})
            _audit(db, current_user, "catalogo_aplicacion", row.id, "alta", _clean(body.posicion) or str(body.componente_id))
        else:
            skipped.append(variante_id)
    db.commit()
    return {"created": created, "skipped": skipped, "parte": _parte_publica(db, body.componente_id)}


@router.post("/import/bom")
def importar_bom(body: BomImportBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    if not body.variantes and not body.filas:
        raise HTTPException(status_code=400, detail="Faltan variantes o filas de componentes")
    brand = _ensure_marca(db, body.marca)
    tipo = _ensure_tipo(db, body.tipo or "Taladro")
    modelo = _ensure_modelo(db, brand.id, tipo.id, body.plataforma)
    _audit(db, current_user, "catalogo_modelo", modelo.id, "alta", modelo.name)

    variant_map: dict[str, models.CatalogoVariante] = {}
    created_variants = []
    for item in body.variantes:
        row, was_new = _ensure_variante_bom(db, modelo.id, item, body.potencia_plataforma, body.observaciones)
        labels = [
            _clean(item.codigo_fabricante),
            _clean(item.denominacion),
            _clean(row.codigo_fabricante),
            _clean(row.denominacion),
        ]
        for label in labels:
            if label:
                variant_map[normalize_lookup(label)] = row
                variant_map[part_code_key(label)] = row
        if was_new:
            created_variants.append(row.id)
            _audit(db, current_user, "catalogo_variante", row.id, "alta", row.codigo_fabricante or row.denominacion or str(row.id))

    if not variant_map and body.filas:
        raise HTTPException(status_code=400, detail="Cargá las variantes de la plataforma antes de los componentes")

    all_variants = list({row.id: row for row in variant_map.values()}.values())
    components_out = []
    apps_created = 0
    for fila in body.filas:
        name = _clean(fila.componente)
        if not name:
            continue
        tipo_pieza = _guess_tipo_pieza(name, fila.tipo_pieza)
        funcion = _clean(fila.funcion) or f"Repuesto de {name}"
        comp_body = ComponenteBody(
            name=name,
            funcion=funcion,
            tipo_pieza=tipo_pieza,
            codigo_original=_clean(fila.codigo_original) or None,
        )
        component, created = _find_or_create_componente(db, comp_body)
        if created:
            _audit(db, current_user, "catalogo_componente", component.id, "alta", component.name)

        targets = []
        for label in fila.modelos_compatibles or []:
            key = normalize_lookup(label)
            code = part_code_key(label)
            found = variant_map.get(key) or variant_map.get(code)
            if found:
                targets.append(found)
        if not targets:
            targets = all_variants
        for variante in targets:
            _, was_new = _ensure_aplicacion(db, component.id, variante.id, fila.posicion, fila.cantidad)
            if was_new:
                apps_created += 1
                _audit(db, current_user, "catalogo_aplicacion", component.id, "alta", f"{name} → {variante.codigo_fabricante or variante.id}")
        components_out.append({
            "id": component.id,
            "name": component.name,
            "codigo_original": component.codigo_original or "",
            "created": created,
            "variantes": [row.id for row in targets],
        })

    db.commit()
    bom = []
    for variante in (
        db.query(models.CatalogoVariante)
        .filter(models.CatalogoVariante.modelo_id == modelo.id)
        .order_by(models.CatalogoVariante.id.asc())
        .all()
    ):
        for app in _aplicaciones(db, variante.id):
            bom.append({**app, "variante_id": variante.id, "codigo_fabricante": variante.codigo_fabricante or ""})
    return {
        "marca": {"id": brand.id, "name": brand.name},
        "tipo": {"id": tipo.id, "name": tipo.name},
        "modelo": _modelo_public(db, modelo),
        "variantes_creadas": created_variants,
        "componentes": components_out,
        "aplicaciones_creadas": apps_created,
        "bom": bom,
    }


@router.delete("/applications/{aplicacion_id}")
def borrar_aplicacion(aplicacion_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoAplicacion, aplicacion_id, "Esa aplicación no está")
    _audit(db, current_user, "catalogo_aplicacion", row.id, "baja", row.posicion or "")
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/measurements")
def crear_medicion(body: MedicionBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    _one(db, models.CatalogoComponente, body.componente_id, "Esa pieza no está")
    atributo = _clean(body.atributo)
    valor = _clean(body.valor)
    if not atributo or not valor:
        raise HTTPException(status_code=400, detail="Faltan el atributo y el valor")
    if body.fuente_id:
        _one(db, models.CatalogoFuente, body.fuente_id, "Esa fuente no está")
    row = models.CatalogoMedicion(
        componente_id=body.componente_id,
        atributo=atributo,
        valor=valor,
        unidad=_clean(body.unidad) or None,
        fuente_id=body.fuente_id,
    )
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_medicion", row.id, "alta", f"{atributo}: {valor}")
    db.commit()
    return {"id": row.id, "atributo": row.atributo, "valor": row.valor, "unidad": row.unidad or ""}


@router.delete("/measurements/{medicion_id}")
def borrar_medicion(medicion_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoMedicion, medicion_id, "Esa medición no está")
    _audit(db, current_user, "catalogo_medicion", row.id, "baja", row.atributo)
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/documents")
def crear_documento(body: DocumentoBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    if not body.variante_id and not body.componente_id:
        raise HTTPException(status_code=400, detail="El documento tiene que ser de una variante o de una pieza")
    if body.variante_id:
        _one(db, models.CatalogoVariante, body.variante_id, "Esa variante no está")
    if body.componente_id:
        _one(db, models.CatalogoComponente, body.componente_id, "Esa pieza no está")
    kind = _clean(body.kind)
    if kind not in KINDS_DOCUMENTO:
        raise HTTPException(status_code=400, detail="El documento es un manual, un despiece, una foto o un documento")
    titulo = _clean(body.titulo)
    url = _clean(body.url)
    if not titulo or not url:
        raise HTTPException(status_code=400, detail="Faltan el título y la dirección")
    if body.fuente_id:
        _one(db, models.CatalogoFuente, body.fuente_id, "Esa fuente no está")
    row = models.CatalogoDocumento(
        variante_id=body.variante_id,
        componente_id=body.componente_id,
        kind=kind,
        titulo=titulo,
        url=url,
        fuente_id=body.fuente_id,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_documento", row.id, "alta", titulo)
    db.commit()
    return {"id": row.id, "kind": row.kind, "titulo": row.titulo, "url": row.url}


@router.delete("/documents/{documento_id}")
def borrar_documento(documento_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoDocumento, documento_id, "Ese documento no está")
    db.query(models.CatalogoZona).filter(models.CatalogoZona.documento_id == row.id).delete(synchronize_session=False)
    _audit(db, current_user, "catalogo_documento", row.id, "baja", row.titulo)
    db.delete(row)
    db.commit()
    return {"ok": True}


def _zona_ok(x, y, w, h) -> None:
    for value in (x, y, w, h):
        if value < 0 or value > 100:
            raise HTTPException(status_code=400, detail="La zona se marca en porcentaje, de 0 a 100")
    if w <= 0 or h <= 0 or x + w > 100 or y + h > 100:
        raise HTTPException(status_code=400, detail="La zona se sale de la imagen")


@router.post("/zones")
def crear_zona(body: ZonaBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    _one(db, models.CatalogoDocumento, body.documento_id, "Ese documento no está")
    if body.componente_id:
        _one(db, models.CatalogoComponente, body.componente_id, "Esa pieza no está")
    _zona_ok(body.x, body.y, body.w, body.h)
    row = models.CatalogoZona(
        documento_id=body.documento_id,
        componente_id=body.componente_id,
        posicion=_clean(body.posicion) or None,
        x=body.x,
        y=body.y,
        w=body.w,
        h=body.h,
    )
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_zona", row.id, "alta", row.posicion or "")
    db.commit()
    return {"id": row.id, "x": row.x, "y": row.y, "w": row.w, "h": row.h, "posicion": row.posicion or ""}


@router.delete("/zones/{zona_id}")
def borrar_zona(zona_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoZona, zona_id, "Esa zona no está")
    _audit(db, current_user, "catalogo_zona", row.id, "baja", row.posicion or "")
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/quotes")
def crear_cotizacion(body: CotizacionBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    if not body.componente_id and not body.variante_id:
        raise HTTPException(status_code=400, detail="La cotización tiene que ser de una pieza o de una variante")
    if body.componente_id:
        _one(db, models.CatalogoComponente, body.componente_id, "Esa pieza no está")
    if body.variante_id:
        _one(db, models.CatalogoVariante, body.variante_id, "Esa variante no está")
    if body.precio <= 0:
        raise HTTPException(status_code=400, detail="Falta el precio")
    moneda = _clean(body.moneda).upper()
    if len(moneda) != 3 or not moneda.isalpha():
        raise HTTPException(status_code=400, detail="La moneda se anota con tres letras, por ejemplo ARS")
    proveedor = _clean(body.proveedor)
    if not proveedor:
        raise HTTPException(status_code=400, detail="Falta el proveedor")
    if body.fuente_id:
        _one(db, models.CatalogoFuente, body.fuente_id, "Esa fuente no está")
    row = models.CatalogoCotizacion(
        componente_id=body.componente_id,
        variante_id=body.variante_id,
        precio=body.precio,
        moneda=moneda,
        proveedor=proveedor,
        url=_clean(body.url) or None,
        fecha=_clean(body.fecha) or _today(),
        disponibilidad=_clean(body.disponibilidad) or None,
        variante_texto=_clean(body.variante_texto) or None,
        fuente_id=body.fuente_id,
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    _audit(db, current_user, "catalogo_cotizacion", row.id, "alta", f"{row.precio} {row.moneda} {row.proveedor}")
    db.commit()
    return _cotizacion_public(row)


@router.delete("/quotes/{cotizacion_id}")
def borrar_cotizacion(cotizacion_id: int, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    row = _one(db, models.CatalogoCotizacion, cotizacion_id, "Esa cotización no está")
    _audit(db, current_user, "catalogo_cotizacion", row.id, "baja", f"{row.precio} {row.moneda}")
    db.delete(row)
    db.commit()
    return {"ok": True}


@router.post("/compatibilities")
def crear_compatibilidad(body: CompatBody, db: db_dependency, current_user: Annotated[dict, Depends(get_current_user)]):
    require_admin(current_user)
    estado = _estado(body.estado)
    if body.origen_id == body.equivalente_id:
        raise HTTPException(status_code=400, detail="Una pieza no es equivalente de sí misma")
    _one(db, models.CatalogoComponente, body.origen_id, "La pieza de origen no está")
    _one(db, models.CatalogoComponente, body.equivalente_id, "La pieza equivalente no está")
    taken = (
        db.query(models.CatalogoCompatibilidad)
        .filter(
            models.CatalogoCompatibilidad.origen_id == body.origen_id,
            models.CatalogoCompatibilidad.equivalente_id == body.equivalente_id,
        )
        .first()
    )
    if taken:
        raise HTTPException(status_code=400, detail="Esa equivalencia ya está cargada. Modificala.")
    fuente_id = _resolver_fuente(db, body)
    evidencia = _clean(body.evidencia)
    _exigir_evidencia(estado, evidencia, fuente_id)
    user_id, user_name = _actor(db, current_user)
    row = models.CatalogoCompatibilidad(
        origen_id=body.origen_id,
        equivalente_id=body.equivalente_id,
        estado=estado,
        evidencia=evidencia or None,
        fuente_id=fuente_id,
        nota=_clean(body.nota) or None,
        user_id=user_id,
        user_name=user_name,
        verificado_en=_today(),
        created_at=datetime.utcnow(),
    )
    db.add(row)
    db.flush()
    _anotar_validacion(db, row, user_id, user_name)
    _audit(db, current_user, "catalogo_compatibilidad", row.id, "alta", ESTADOS[estado])
    db.commit()
    return _compat_public(db, row)


@router.put("/compatibilities/{compatibilidad_id}")
def editar_compatibilidad(
    compatibilidad_id: int,
    body: CompatBody,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    row = _one(db, models.CatalogoCompatibilidad, compatibilidad_id, "Esa equivalencia no está")
    estado = _estado(body.estado)
    if body.origen_id != row.origen_id or body.equivalente_id != row.equivalente_id:
        raise HTTPException(status_code=400, detail="Para cambiar las piezas, cargá otra equivalencia")
    fuente_id = _resolver_fuente(db, body)
    evidencia = _clean(body.evidencia)
    _exigir_evidencia(estado, evidencia, fuente_id)
    user_id, user_name = _actor(db, current_user)
    row.estado = estado
    row.evidencia = evidencia or None
    row.fuente_id = fuente_id
    row.nota = _clean(body.nota) or None
    row.user_id = user_id
    row.user_name = user_name
    row.verificado_en = _today()
    _anotar_validacion(db, row, user_id, user_name)
    _audit(db, current_user, "catalogo_compatibilidad", row.id, "cambio", ESTADOS[estado])
    db.commit()
    return _compat_public(db, row)


@router.delete("/compatibilities/{compatibilidad_id}")
def borrar_compatibilidad(
    compatibilidad_id: int,
    db: db_dependency,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    require_admin(current_user)
    row = _one(db, models.CatalogoCompatibilidad, compatibilidad_id, "Esa equivalencia no está")
    summary = f"{row.origen_id}->{row.equivalente_id} {row.estado}"
    db.query(models.CatalogoValidacion).filter(models.CatalogoValidacion.compatibilidad_id == row.id).delete(synchronize_session=False)
    _audit(db, current_user, "catalogo_compatibilidad", row.id, "baja", summary)
    db.delete(row)
    db.commit()
    return {"ok": True}
