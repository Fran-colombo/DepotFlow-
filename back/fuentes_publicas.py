"""Busca despieces y precios ya publicados. No inventa datos ni dibuja despieces."""

import html
import json
import re
from datetime import datetime, timedelta

import httpx

from item_categories import normalize_lookup

BOSCH_SEARCH = "https://www.bosch-professional.com/ar/es/searchfrontend/"
MERCADO_LIBRE_SEARCH = "https://api.mercadolibre.com/sites/MLA/search"
TIMEOUT = 12.0
CACHE_HOURS = 12
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "es-AR,es;q=0.9",
    "Accept": "text/html,application/json",
}
PRODUCT_RE = re.compile(
    r"href=(https://www\.bosch-professional\.com/ar/es/products/[^\s\"<>]+)\s+title=([^>]*?)\s+data-track",
    re.I,
)
PDF_RE = re.compile(
    r'href="(https://www\.bosch-professional\.com/binary/manualsmedia/[^"]+\.pdf)"',
    re.I,
)
IMAGE_RE = re.compile(
    r"https://www\.bosch-professional\.com/[^\s\"']+product-image/[^\s\"']+",
    re.I,
)
VOLTAGE_RE = re.compile(r"\b(110|127|220|230)\s*v\b", re.I)


def phrase_in(needle: str, text: str) -> bool:
    name = normalize_lookup(needle)
    haystack = normalize_lookup(text)
    if not name or not haystack:
        return False
    return re.search(r"(?<![a-z0-9])" + re.escape(name) + r"(?![a-z0-9])", haystack) is not None


def _is_bosch(brand: str) -> bool:
    key = normalize_lookup(brand)
    return key == "bosch" or key.startswith("bosch ")


def _voltages(text: str) -> set[str]:
    return {match.group(1) for match in VOLTAGE_RE.finditer(text or "")}


def _client() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT, follow_redirects=True, headers=HEADERS)


def _bosch_hits(query: str) -> list[dict]:
    with _client() as client:
        response = client.get(BOSCH_SEARCH, params={"q": query})
        response.raise_for_status()
        text = response.text
        final = str(response.url).split("?")[0]
    found = []
    seen = set()
    if "/products/" in final:
        title = _og_title(text)
        if title:
            seen.add(final)
            found.append({"titulo": title, "url": final})
    for url, title in PRODUCT_RE.findall(text):
        clean_url = html.unescape(url).split("?")[0]
        clean_title = " ".join(html.unescape(title).split())
        if clean_url in seen or not clean_title:
            continue
        seen.add(clean_url)
        found.append({"titulo": clean_title, "url": clean_url})
    return found


def _og_title(text: str) -> str:
    match = re.search(r'property="og:title"\s+content="([^"]+)"', text or "", flags=re.I)
    if not match:
        match = re.search(r'content="([^"]+)"\s+property="og:title"', text or "", flags=re.I)
    if not match:
        return ""
    title = " ".join(html.unescape(match.group(1)).split())
    return title.split("|", 1)[0].strip()


def _code_key(value: str) -> str:
    return "".join(ch for ch in (value or "").upper() if ch.isalnum())


def _url_has_code(url: str, code: str) -> bool:
    if not code or len(code) < 5:
        return False
    slug = html.unescape(url or "").split("?")[0].rstrip("/").rsplit("/", 1)[-1].upper()
    return slug == code or slug.endswith("-" + code)


def _elegir_bosch(model_name: str, commercial: str) -> list[dict]:
    """El código de pedido no está en el título: Bosch redirige a la ficha y el número queda en la URL."""
    model_text = " ".join((model_name or "").split())
    code_text = " ".join((commercial or "").split())
    queries = []
    for text in (code_text, model_text):
        if text and text not in queries:
            queries.append(text)
    if not queries:
        return []
    raw = []
    seen = set()
    code = _code_key(code_text)
    for query in queries:
        for hit in _bosch_hits(query):
            if hit["url"] in seen:
                continue
            seen.add(hit["url"])
            raw.append(hit)
        if code and any(_url_has_code(hit["url"], code) for hit in raw):
            break
    if code:
        exact = [hit for hit in raw if _url_has_code(hit["url"], code)]
        if exact:
            return exact
    needle = model_text or code_text
    return [hit for hit in raw if phrase_in(needle, hit["titulo"])]


def _bosch_page(url: str) -> dict:
    with _client() as client:
        response = client.get(url)
        response.raise_for_status()
        text = response.text
    images = []
    for image in IMAGE_RE.findall(text):
        if image not in images:
            images.append(image)
    manuals = []
    for pdf in PDF_RE.findall(text):
        if pdf not in manuals:
            manuals.append(pdf)
    return {
        "imagen": images[-1] if images else "",
        "manuales": [{"url": pdf, "nombre": pdf.rsplit("/", 1)[-1]} for pdf in manuals],
        "tensiones": sorted(_voltages(text)),
    }


def buscar_despiece_bosch(brand: str, model_name: str, commercial: str, tension: str) -> dict:
    if not _is_bosch(brand) and normalize_lookup(brand):
        return {
            "fuente": "",
            "productos": [],
            "error": f"No hay catálogo público conectado para {brand}.",
        }
    if not _is_bosch(brand) and not normalize_lookup(brand):
        return {
            "fuente": "",
            "productos": [],
            "error": "Falta la marca para buscar el despiece publicado.",
        }
    query = " ".join(part for part in (model_name, commercial) if (part or "").strip())
    hits = _elegir_bosch(model_name, commercial)
    wanted = "".join(ch for ch in tension or "" if ch.isdigit())
    productos = []
    rejected_voltage = False
    for hit in hits[:3]:
        page = _bosch_page(hit["url"])
        mentioned = page.pop("tensiones")
        confirms = bool(wanted) and wanted in mentioned
        rejects = bool(wanted) and mentioned and wanted not in mentioned
        if rejects:
            rejected_voltage = True
            continue
        productos.append({
            **hit,
            **page,
            "tension_confirmada": confirms,
            "tensiones": mentioned,
        })
    error = ""
    if not productos and rejected_voltage:
        error = "Bosch publicó este modelo, pero no con la tensión cargada."
    elif not productos:
        error = "Bosch no publicó un despiece de esa marca y ese modelo."
    return {"fuente": "Bosch Professional", "consulta": query, "productos": productos, "error": error}


def _plain_html(text: str) -> str:
    cleaned = re.sub(r"<script[\s\S]*?</script>", " ", text or "", flags=re.I)
    cleaned = re.sub(r"<style[\s\S]*?</style>", " ", cleaned, flags=re.I)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    return re.sub(r"\s+", " ", html.unescape(cleaned)).strip()


def _between(plain: str, start: str, end: str) -> str:
    match = re.search(re.escape(start) + r"\s+(.+?)\s+" + re.escape(end), plain, flags=re.I)
    if not match:
        return ""
    return " ".join(match.group(1).split())


def specs_desde_texto_bosch(plain: str) -> dict:
    """Lee solo etiquetas que están en el texto. Si falta una, el campo queda vacío."""
    potencia = _between(plain, "Potencia absorbida", "Velocidad en vacío")
    velocidad = _between(plain, "Velocidad en vacío", "Diámetro del disco")
    disco = _between(plain, "Diámetro del disco", "Rosca del eje")
    rosca = _between(plain, "Rosca del eje amolador", "Peso")
    peso = _between(plain, "Peso", "Interruptor")
    notes = []
    if disco:
        notes.append(f"Diámetro del disco {disco}.")
    if rosca:
        notes.append(f"Rosca del eje {rosca}.")
    if peso:
        notes.append(f"Peso {peso}.")
    pedido = ""
    match = re.search(r"\b(0\s*601\s*[0-9A-Z]{3}\s*[0-9A-Z]{3})\b", plain, flags=re.I)
    if match:
        pedido = " ".join(match.group(1).upper().split())
    codes = []
    for code in re.findall(r"\b(3\d{3}[A-Z0-9]{6})\b", plain.upper()):
        if code not in codes:
            codes.append(code)
    tech = re.search(r"Datos técnicos\s+(.+?)\s+¿Necesita", plain, flags=re.I)
    tension = ""
    if tech:
        volts = sorted(_voltages(tech.group(1)))
        if len(volts) == 1:
            tension = f"{volts[0]} V"
    return {
        "potencia": potencia,
        "velocidad": velocidad,
        "tension": tension,
        "denominacion": pedido,
        "codigo_fabricante": codes[0] if len(codes) == 1 else "",
        "observaciones": " ".join(notes),
    }


def proponer_ficha_bosch(model_name: str, commercial: str = "") -> dict:
    query = " ".join(part for part in (model_name, commercial) if (part or "").strip())
    hits = _elegir_bosch(model_name, commercial)
    code = _code_key(commercial)
    if not hits:
        return {
            "error": "Bosch no publicó una ficha con esa marca y ese modelo.",
            "documentos": [],
        }
    hit = hits[0]
    with _client() as client:
        response = client.get(hit["url"])
        response.raise_for_status()
        text = response.text
    images = []
    for image in IMAGE_RE.findall(text):
        if image not in images:
            images.append(image)
    manuals = []
    for pdf in PDF_RE.findall(text):
        if pdf not in manuals:
            manuals.append(pdf)
    specs = specs_desde_texto_bosch(_plain_html(text))
    if code and specs.get("codigo_fabricante") and code != "".join(ch for ch in specs["codigo_fabricante"] if ch.isalnum()):
        specs["codigo_pagina"] = specs["codigo_fabricante"]
        specs["codigo_fabricante"] = ""
        specs["aviso_codigo"] = "La página muestra otro código. No se reemplazó el cargado."
    documentos = []
    if images:
        documentos.append({
            "kind": "foto",
            "titulo": hit["titulo"] or model_name,
            "url": images[-1],
        })
    for pdf in manuals:
        nombre = pdf.rsplit("/", 1)[-1]
        kind = "manual_usuario"
        titulo = nombre
        lower = nombre.lower()
        if "warranty" in lower or "vence" in lower:
            kind = "documento"
            titulo = "Documento publicado por Bosch"
        documentos.append({"kind": kind, "titulo": titulo, "url": pdf})
    return {
        "error": "",
        "fuente": {
            "titulo": "Bosch Professional Argentina",
            "url": hit["url"],
            "clase": "oficial",
        },
        "titulo": hit["titulo"],
        "url": hit["url"],
        **specs,
        "documentos": documentos,
    }


def buscar_mercadolibre(query: str) -> tuple[list, str]:
    with _client() as client:
        response = client.get(MERCADO_LIBRE_SEARCH, params={"q": query, "limit": 12})
    if response.status_code == 403:
        return [], "Mercado Libre no dejó consultar el precio. No se inventó ninguno."
    if response.status_code >= 400:
        return [], "Mercado Libre no respondió. No se inventó un precio."
    try:
        payload = response.json()
    except ValueError:
        return [], "Mercado Libre no respondió. No se inventó un precio."
    rows = []
    for item in payload.get("results") or []:
        if not isinstance(item, dict):
            continue
        currency = str(item.get("currency_id") or "")
        if currency and currency != "ARS":
            continue
        try:
            price = int(round(float(item.get("price"))))
        except (TypeError, ValueError):
            continue
        if price <= 0:
            continue
        title = str(item.get("title") or "").strip()
        url = str(item.get("permalink") or "").strip()
        if not title or not url:
            continue
        rows.append({
            "titulo": title,
            "precio": price,
            "moneda": currency or "ARS",
            "url": url,
            "imagen": str(item.get("thumbnail") or ""),
            "condicion": "nueva" if item.get("condition") == "new" else "usada",
            "fuente": "Mercado Libre",
        })
    return rows, ""


def _load_cache(db, modelo_id: int, kind: str, query: str):
    import models

    return (
        db.query(models.ConsultaPublica)
        .filter(
            models.ConsultaPublica.modelo_tecnico_id == modelo_id,
            models.ConsultaPublica.kind == kind,
            models.ConsultaPublica.query == query,
        )
        .order_by(models.ConsultaPublica.id.desc())
        .first()
    )


def _store_cache(db, modelo_id: int, kind: str, query: str, payload, error: str):
    import models

    row = _load_cache(db, modelo_id, kind, query)
    if not row:
        row = models.ConsultaPublica(
            modelo_tecnico_id=modelo_id,
            kind=kind,
            query=query,
        )
        db.add(row)
    row.payload = json.dumps(payload, ensure_ascii=False)
    row.error = error or None
    row.consulted_at = datetime.utcnow()
    db.flush()


def _fresh(row) -> bool:
    if not row or not row.consulted_at:
        return False
    return row.consulted_at >= datetime.utcnow() - timedelta(hours=CACHE_HOURS)


def proponer_ficha(brand: str, model_name: str, commercial: str = "") -> dict:
    if _is_bosch(brand):
        return proponer_ficha_bosch(model_name, commercial)
    from fichas_marcas import proponer_otra

    return proponer_otra(brand, model_name, commercial)


def buscar_despiece(brand: str, model_name: str, commercial: str, tension: str) -> dict:
    if _is_bosch(brand) or not normalize_lookup(brand):
        found = buscar_despiece_bosch(brand, model_name, commercial, tension)
        found["solo_ficha"] = _is_bosch(brand)
        return found
    from fichas_marcas import ficha_a_despiece, marca_fuente, proponer_otra

    if not marca_fuente(brand):
        found = buscar_despiece_bosch(brand, model_name, commercial, tension)
        found["solo_ficha"] = False
        return found
    try:
        ficha = proponer_otra(brand, model_name, commercial)
    except httpx.HTTPError:
        raise
    return ficha_a_despiece(ficha, tension)


def despiece_publicado(db, model) -> dict:
    brand = model.marca.name if model.marca else ""
    query = " ".join(
        part for part in (model.name, model.numero_comercial or "") if (part or "").strip()
    )
    cached = _load_cache(db, model.id, "despiece", query)
    if _fresh(cached):
        saved = json.loads(cached.payload or "{}")
        saved["guardado"] = True
        return saved
    try:
        found = buscar_despiece(brand, model.name, model.numero_comercial or "", model.tension or "")
    except httpx.HTTPError:
        found = {
            "fuente": "Bosch Professional",
            "consulta": query,
            "productos": [],
            "error": "No se pudo consultar el despiece publicado. Se muestra lo último que se había guardado.",
        }
        if cached and cached.payload:
            previous = json.loads(cached.payload)
            previous["error"] = found["error"]
            previous["guardado"] = True
            return previous
    _store_cache(db, model.id, "despiece", query, found, found.get("error") or "")
    found["guardado"] = False
    return found


def precios_publicados(db, model) -> tuple[list, str]:
    brand = model.marca.name if model.marca else ""
    query = " ".join(part for part in (brand, model.name, model.tipo or "") if (part or "").strip())
    cached = _load_cache(db, model.id, "precio", query)
    if _fresh(cached):
        saved = json.loads(cached.payload or "[]")
        return saved, "" if saved else (cached.error or "")
    try:
        rows, error = buscar_mercadolibre(query)
    except httpx.HTTPError:
        error = "No se pudo consultar Mercado Libre. No se inventó un precio."
        rows = []
        if cached and cached.payload:
            return json.loads(cached.payload), error
    exact = [
        row for row in rows
        if row["condicion"] == "nueva" and phrase_in(model.name, row["titulo"])
    ]
    if brand and not _is_bosch(brand):
        exact = [row for row in exact if phrase_in(brand, row["titulo"])]
    tension = "".join(ch for ch in (model.tension or "") if ch.isdigit())
    if tension:
        with_voltage = [
            row for row in exact
            if re.search(r"(?<!\d)" + re.escape(tension) + r"(?!\d)", row["titulo"])
        ]
        if with_voltage:
            exact = with_voltage
    today = datetime.now().date().isoformat()
    for row in exact:
        row["fecha"] = today
    if not exact and not error:
        error = "No hay una publicación nueva con esta marca y este modelo. No se inventó un precio."
    _store_cache(db, model.id, "precio", query, exact, error if not exact else "")
    if not exact:
        return [], error
    return exact, ""


def precio_pieza_publicado(db, model, code: str):
    query = " ".join(code.split())
    kind = f"pieza:{query}"
    cached = _load_cache(db, model.id, kind, query)
    if _fresh(cached):
        saved = json.loads(cached.payload or "null")
        return saved, cached.error or ""
    try:
        rows, error = buscar_mercadolibre(query)
    except httpx.HTTPError:
        error = "No se pudo consultar Mercado Libre. No se inventó un precio."
        rows = []
        if cached and cached.payload:
            return json.loads(cached.payload), error
    key = "".join(ch for ch in query.upper() if ch.isalnum())
    exact = []
    for row in rows:
        title_key = "".join(ch for ch in row["titulo"].upper() if ch.isalnum())
        if key and key in title_key:
            exact.append(row)
    chosen = min(exact, key=lambda row: row["precio"]) if exact else None
    if chosen:
        chosen["fecha"] = datetime.now().date().isoformat()
    _store_cache(db, model.id, kind, query, chosen, "" if chosen else (error or "No hay una publicación con ese código."))
    if chosen:
        return chosen, ""
    if error:
        return None, error
    return None, "No hay una publicación con ese código."
