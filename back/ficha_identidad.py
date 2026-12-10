"""Marca y código de una pieza, para buscar la ficha del fabricante."""

import json
import re

from item_categories import category_is_consumable, category_is_repairable, normalize_lookup
from item_service import ItemServiceError


def pide_ficha(db, category_name: str) -> bool:
    if category_is_consumable(db, category_name or ""):
        return False
    if category_is_repairable(db, category_name or ""):
        return True
    key = normalize_lookup(category_name or "")
    if any(token in key for token in ("herramienta", "maquina", "vehiculo", "camion", "transporte")):
        return True
    return re.search(r"(^| )auto( |$)", key) is not None


def extras_limpios(extras) -> list:
    rows = []
    for row in extras or []:
        if isinstance(row, dict):
            etiqueta = str(row.get("etiqueta") or "").strip()
            valor = str(row.get("valor") or "").strip()
        else:
            etiqueta = str(getattr(row, "etiqueta", "") or "").strip()
            valor = str(getattr(row, "valor", "") or "").strip()
        if etiqueta and valor:
            rows.append({"etiqueta": etiqueta, "valor": valor})
    return rows


def leer_extras(raw) -> list:
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    return extras_limpios(data)


def exigir_identidad(db, item, marca, codigo) -> None:
    if not item.track_units or item.inner_quantity:
        return
    if not pide_ficha(db, item.category):
        return
    if not str(marca or "").strip() or not str(codigo or "").strip():
        raise ItemServiceError("Cada pieza necesita el nombre, la marca y el código del fabricante")


def guardar_identidad(unit, marca, codigo, extras) -> None:
    unit.marca = str(marca or "").strip() or None
    unit.codigo_fabricante = str(codigo or "").strip() or None
    clean = extras_limpios(extras)
    unit.datos_extra = json.dumps(clean, ensure_ascii=False) if clean else None


_MARCAS = (
    ("black & decker", "Black+Decker"),
    ("black and decker", "Black+Decker"),
    ("black+decker", "Black+Decker"),
    ("dowen pagio", "Dowen Pagio"),
    ("de walt", "DeWalt"),
    ("dewalt", "DeWalt"),
    ("makita", "Makita"),
    ("bosch", "Bosch"),
    ("hamilton", "Hamilton"),
    ("einhell", "Einhell"),
    ("skil", "Skil"),
    ("dowen", "Dowen Pagio"),
)

_RUIDO = {
    "amoladora", "amoladoras", "chica", "chicas", "grande", "pata", "rota", "roto",
    "angular", "herramienta", "herramientas", "maquina", "maquinas", "electrica",
    "electricas", "mano", "obra", "del", "fondo", "verde", "nueva", "nuevo", "la", "el",
}


def pista_en_texto(*partes) -> dict:
    """Lee marca y código si están escritos en el nombre. No inventa datos."""
    vacia = {"marca": "", "modelo": "", "codigo": "", "texto": ""}
    textos = [str(parte or "").strip() for parte in partes if str(parte or "").strip()]
    original = " ".join(textos)
    if not original:
        return vacia
    vacia["texto"] = textos[0]
    key = normalize_lookup(original)
    marca = ""
    resto = key
    for needle, label in _MARCAS:
        if re.search(rf"(^| ){re.escape(needle)}( |$)", key):
            marca = label
            resto = re.sub(rf"(^| ){re.escape(needle)}( |$)", " ", key).strip()
            break
    tokens = [token for token in resto.split() if token and token not in _RUIDO]
    modelo = ""
    codigo = ""
    index = 0
    while index < len(tokens):
        token = tokens[index]
        nxt = tokens[index + 1] if index + 1 < len(tokens) else ""
        if token.isalpha() and len(token) >= 2 and re.fullmatch(r"\d{2,4}(?:-\d{2,4})?", nxt or ""):
            partes = [token, nxt]
            cursor = index + 2
            while cursor < len(tokens):
                extra = tokens[cursor]
                if any(ch.isdigit() for ch in extra) or not extra.isalpha() or not 1 <= len(extra) <= 4:
                    break
                if extra in _RUIDO:
                    break
                partes.append(extra)
                cursor += 1
            modelo = " ".join(partes).upper()
            codigo = f"{token}{nxt}".upper() if nxt.isdigit() else ""
            break
        compact = "".join(ch for ch in token if ch.isalnum())
        digits = any(ch.isdigit() for ch in compact)
        letters = any(ch.isalpha() for ch in compact)
        year = len(compact) == 4 and compact.isdigit() and compact.startswith(("19", "20"))
        if marca and token.isdigit() and not year and 3 <= len(token) <= 6:
            modelo = token
            codigo = token
            break
        if digits and not year and len(compact) >= 4 and (letters or len(compact) >= 5):
            codigo = compact.upper()
            break
        index += 1
    return {"marca": marca, "modelo": modelo, "codigo": codigo, "texto": textos[0]}


def argumentos_busqueda(unit) -> tuple[str, str, str, str]:
    marca = str(getattr(unit, "marca", None) or "").strip()
    codigo = str(getattr(unit, "codigo_fabricante", None) or "").strip()
    modelo = codigo
    tension = ""
    for row in leer_extras(getattr(unit, "datos_extra", None)):
        label = normalize_lookup(row["etiqueta"])
        if label in {"modelo", "modelo comercial"} and row["valor"]:
            modelo = row["valor"]
        if label in {"tension", "voltaje"} and row["valor"]:
            tension = row["valor"]
    return marca, modelo, codigo, tension
