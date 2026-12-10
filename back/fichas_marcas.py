"""Fichas publicadas por el fabricante. No copia despieces de otra variante ni completa datos que la página no trae."""

import html
import re

import httpx

from fuentes_publicas import _client, _plain_html
from item_categories import normalize_lookup

MAKITA_API = "https://makita.com.ar/wp-json/wp/v2/product"
DEWALT_SITEMAP = "https://www.dewalt.com.ar/es-ar/product/sitemap.xml"
DOWEN_SEARCH = "https://dowenpagioweb.com.ar/search"
HAMILTON_SITEMAP = "https://hamilton.com.ar/wp-sitemap.xml"
HAMILTON_SITEMAP_ALT = "https://hamilton.com.ar/product-sitemap.xml"
EINHELL_PRODUCT = "https://www.einhell.com.ar/p/{code}/"
EINHELL_SITEMAP = "https://www.einhell.com.ar/sitemap.xml"
BD_SEARCH = "https://ar.blackanddecker.global/searchlanding"
BD_ORIGIN = "https://ar.blackanddecker.global"

MUESTRAS = (
    {
        "marca": "Makita",
        "marca_key": "makita",
        "tipo": "amoladora",
        "modelo": "GA5021C",
        "codigo": "GA5021C",
        "potencia": "1450 W",
        "velocidad": "10000 RPM",
        "observaciones": "Diámetro 125 mm (5\"). Peso 2.9 – 4.1 kg. Tamaño 390x139x120 mm.",
        "fuente_titulo": "Makita Argentina",
        "fuente_url": "https://makita.com.ar/producto/404-amoladora-makita-125mm-5-1450-w/",
        "fuente_nota": "Ficha de GA5021C. La página no publica la lista de componentes.",
        "imagen": "https://makita.com.ar/wp-content/uploads/2024/08/amoladora-makita-125mm-5-1450w-ga5021c.jpg",
    },
    {
        "marca": "DeWalt",
        "marca_key": "dewalt",
        "tipo": "amoladora",
        "modelo": "DWE4120",
        "codigo": "DWE4120-AR",
        "potencia": "900 W",
        "observaciones": "Diámetro 115 mm (4-1/2 pulg.).",
        "fuente_titulo": "DeWalt Argentina",
        "fuente_url": "https://www.dewalt.com.ar/es-ar/producto/dwe4120-ar/amoladora-angular-4-12-pulg-115mm",
        "fuente_nota": "Ficha de DWE4120-AR. La página no publica rpm, tensión ni la lista de componentes.",
        "imagen": "https://assets.dewalt.com.ar/LAG/PRODUCT/IMAGES/HIRES/WHITEBG/DWE4120_1.jpg",
    },
    {
        "marca": "Dowen Pagio",
        "marca_key": "dowen pagio",
        "tipo": "amoladora",
        "modelo": "9993180",
        "codigo": "9993180",
        "tension": "18 V",
        "velocidad": "11000 RPM",
        "observaciones": "Diámetro del disco 115 mm. Eje M14.",
        "fuente_titulo": "Dowen Pagio",
        "fuente_url": "https://dowenpagioweb.com.ar/producto/amoladora-angular-a-bateria-18v-flex-one-115-mm-9993180",
        "fuente_nota": "Ficha de 9993180. Los 220 V de la página son del cargador, no de la máquina. No hay lista de componentes.",
        "imagen": "https://cdn.prod.website-files.com/694430392d8e2afaf2952ff4/694b0b9dac1961c7fd7cb0b2_9993180_WEB.webp",
    },
    {
        "marca": "Hamilton",
        "marca_key": "hamilton",
        "tipo": "taladro",
        "modelo": "HTP001",
        "codigo": "HTP001",
        "potencia": "500 W",
        "tension": "220V – 240V",
        "frecuencia": "50/60 Hz",
        "velocidad": "0-2800 RPM",
        "observaciones": "Mandril 13 mm. Tasa de impactos 0-44800 BPM.",
        "fuente_titulo": "Hamilton Professional",
        "fuente_url": "https://hamilton.com.ar/producto/taladro-percutor-500w-hamilton-htp001/",
        "fuente_nota": "Ficha de HTP001. La página no publica la lista de componentes.",
        "imagen": "https://hamilton.com.ar/wp-content/uploads/2023/04/HTP001.jpg",
    },
    {
        "marca": "Einhell",
        "marca_key": "einhell",
        "tipo": "amoladora",
        "modelo": "AXXIO 18/115",
        "codigo": "4431154",
        "potencia": "700 W",
        "tension": "18 V",
        "velocidad": "8500 rpm",
        "observaciones": "Diámetro máximo de disco 115 mm. Peso 1.73 kg. Motor sin escobillas. La ficha publica 700 W junto a la clase de equivalencia de cable.",
        "fuente_titulo": "Einhell Argentina",
        "fuente_url": "https://www.einhell.com.ar/p/4431154/",
        "fuente_nota": "Ficha del artículo 4431154. La página no publica la lista de componentes.",
        "imagen": "https://d2c5rvsfjg2eub.cloudfront.net/image/208244749100/image_ab0tjjca213dheg4aeqe7nip4b/-FJPG-FWEBP-B800",
    },
    {
        "marca": "Black+Decker",
        "marca_key": "black+decker",
        "tipo": "lijadora",
        "modelo": "WP1500K",
        "codigo": "WP1500K-AR",
        "potencia": "1300 W",
        "observaciones": "Disco 7 pulgadas. Empuñadura lateral de 3 posiciones.",
        "fuente_titulo": "Black+Decker Argentina",
        "fuente_url": "https://ar.blackanddecker.global/producto/wp1500k-ar/pulidoralijadora-caja-plastica-7-1300w",
        "fuente_nota": "Ficha de WP1500K-AR. La página no publica una foto de producto distinta del reemplazo de categoría, ni la lista de componentes.",
        "imagen": "",
    },
)


def _alnum(value: str) -> str:
    return "".join(ch for ch in str(value or "").upper() if ch.isalnum())


def _tokens(model_name: str, commercial: str) -> list[str]:
    tokens = []
    for raw in (commercial, model_name):
        token = _alnum(raw)
        if len(token) >= 4 and any(ch.isdigit() for ch in token) and token not in tokens:
            tokens.append(token)
    return tokens


def _bounded(text: str, token: str) -> bool:
    if not token:
        return False
    start = 0
    while True:
        index = text.find(token, start)
        if index < 0:
            return False
        before = text[index - 1] if index else ""
        after = text[index + len(token)] if index + len(token) < len(text) else ""
        if not before.isdigit() and not after.isdigit():
            return True
        start = index + 1


def _url_matches(url: str, token: str) -> bool:
    for part in (url or "").split("?")[0].split("/"):
        if _bounded(_alnum(part), token):
            return True
    return False


def marca_fuente(brand: str) -> str:
    key = normalize_lookup(brand)
    compact = "".join(ch for ch in key if ch.isalnum())
    if compact == "bosch" or key.startswith("bosch "):
        return "bosch"
    if compact == "makita" or key.startswith("makita "):
        return "makita"
    if compact.startswith("dowen"):
        return "dowen"
    if compact == "dewalt" or key.startswith("dewalt ") or key.startswith("de walt"):
        return "dewalt"
    if compact.startswith("blackdecker") or compact.startswith("blackanddecker"):
        return "blackdecker"
    if compact == "hamilton" or key.startswith("hamilton "):
        return "hamilton"
    if compact == "einhell" or key.startswith("einhell "):
        return "einhell"
    return ""


def _nombre(kind: str) -> str:
    return {
        "makita": "Makita Argentina",
        "dowen": "Dowen Pagio",
        "dewalt": "DeWalt Argentina",
        "blackdecker": "Black+Decker Argentina",
        "hamilton": "Hamilton Professional",
        "einhell": "Einhell Argentina",
    }.get(kind, "el fabricante")


def _vacia(kind: str) -> dict:
    nombre = _nombre(kind)
    return {
        "error": f"{nombre} publica la ficha por el código del producto. Cargá ese código para leerla.",
        "documentos": [],
    }


def _no_encontro(kind: str) -> dict:
    return {
        "error": f"{_nombre(kind)} no publicó una ficha con ese código.",
        "documentos": [],
    }


def _title(page: str, fallback: str) -> str:
    match = re.search(r"<title>([^<]+)</title>", page or "", flags=re.I)
    if not match:
        return fallback
    title = " ".join(html.unescape(match.group(1)).split())
    return title.split("|")[0].strip() or fallback


def _locs(page: str) -> list[str]:
    return [html.unescape(item.strip()) for item in re.findall(r"<loc>\s*([^<]+)\s*</loc>", page or "")]


def _codigo_publicado(url: str, token: str, commercial: str) -> tuple[str, str]:
    loaded = _alnum(commercial)
    published = ""
    for part in (url or "").split("?")[0].split("/"):
        key = _alnum(part)
        if key and _bounded(key, token) and (key == token or key.startswith(token)):
            published = part.upper()
            break
    if not published and token:
        published = token
    if loaded and published and loaded != _alnum(published) and not _alnum(published).startswith(loaded):
        return "", "La página muestra otro código. No se reemplazó el cargado."
    if loaded and _alnum(published).startswith(loaded):
        return published, ""
    if not loaded:
        return published, ""
    return loaded and commercial.strip() or published, ""


def _documentos(titulo: str, page_url: str, image: str, manuals: list[str]) -> list[dict]:
    rows = []
    if image:
        rows.append({"kind": "foto", "titulo": titulo or "Foto publicada", "url": image})
    for pdf in manuals:
        rows.append({"kind": "manual_usuario", "titulo": pdf.rsplit("/", 1)[-1], "url": pdf})
    if page_url:
        rows.append({"kind": "documento", "titulo": "Ficha publicada", "url": page_url})
    return rows


def _pdfs(page: str, host: str) -> list[str]:
    found = []
    for url in re.findall(r'href="(https?://[^"]+\.pdf[^"]*)"', page or "", flags=re.I):
        clean = html.unescape(url).split("?")[0]
        if host not in clean or clean in found:
            continue
        found.append(clean)
    return found


def _image(page: str, pattern: str, token: str = "", reject: str = "") -> str:
    chosen = ""
    for url in re.findall(pattern, page or "", flags=re.I):
        clean = html.unescape(url).split(" ")[0].strip()
        if reject and reject in clean.lower():
            continue
        if re.search(r"-\d+x\d+\.", clean):
            continue
        if re.search(r"\.(?:js|css|svg|xml)(?:$|\?)", clean, flags=re.I):
            continue
        if token and token.lower() in clean.lower():
            return clean
        if not chosen:
            chosen = clean
    return chosen


def _armar(kind: str, page_url: str, titulo: str, specs: dict, documentos: list, commercial: str, token: str) -> dict:
    codigo, aviso = _codigo_publicado(page_url, token, commercial)
    result = {
        "error": "",
        "fuente": {"titulo": _nombre(kind), "url": page_url, "clase": "oficial"},
        "titulo": titulo,
        "url": page_url,
        "potencia": specs.get("potencia") or "",
        "velocidad": specs.get("velocidad") or "",
        "tension": specs.get("tension") or "",
        "frecuencia": specs.get("frecuencia") or "",
        "denominacion": specs.get("denominacion") or "",
        "codigo_fabricante": codigo,
        "observaciones": specs.get("observaciones") or "",
        "documentos": documentos,
    }
    if aviso:
        result["aviso_codigo"] = aviso
        result["codigo_fabricante"] = ""
    return result


def _notes(*parts: str) -> str:
    return " ".join(part.strip() for part in parts if (part or "").strip())


def _watts(match: re.Match | None) -> str:
    if not match:
        return ""
    number = match.group(1).replace(".", "").replace(",", "")
    if not number.isdigit():
        return ""
    return f"{int(number)} W"


def _specs_makita(plain: str) -> dict:
    match = re.search(
        r"Potencia\s+(\d+)\s*W\s+RPM\s+(\d+)\s*RPM\s+Di[aá]metro\s+(.+?)\s+Peso\s+(.+?)\s+Tama[nñ]o\s+(\d+x\d+x\d+\s*mm)",
        plain,
        flags=re.I,
    )
    if not match:
        return {}
    disco = re.sub(r"\s+([\"')])", r"\1", match.group(3).strip())
    peso, size = match.group(4).strip(), match.group(5).strip()
    return {
        "potencia": f"{match.group(1)} W",
        "velocidad": f"{match.group(2)} RPM",
        "observaciones": _notes(f"Diámetro {disco}.", f"Peso {peso}.", f"Tamaño {size}."),
    }


def _specs_dewalt(plain: str, title: str) -> dict:
    watts = re.findall(r"\bde\s+(\d{2,4})\s*W\b", plain, flags=re.I)
    unique = list(dict.fromkeys(watts))
    notes = []
    mm = re.search(r"(\d+)\s*mm", title, flags=re.I)
    inches = re.search(r"(\d-\d/\d)\s*pulg", title, flags=re.I)
    if mm and inches:
        notes.append(f"Diámetro {mm.group(1)} mm ({inches.group(1)} pulg.).")
    elif mm:
        notes.append(f"Diámetro {mm.group(1)} mm.")
    return {
        "potencia": f"{unique[0]} W" if len(unique) == 1 else "",
        "observaciones": _notes(*notes),
    }


def _specs_dowen(plain: str) -> dict:
    tension = ""
    for match in re.finditer(r"Tensión(\s+Cargador)?\s+(\d+)\s*V", plain, flags=re.I):
        if match.group(1):
            continue
        tension = f"{match.group(2)} V"
        break
    speed = re.search(r"Velocidad\s+(\d+)\s*RPM", plain, flags=re.I)
    disco = re.search(r"Di[aá]metro Disco:\s*(\d+\s*mm)", plain, flags=re.I)
    eje = re.search(r"Eje:\s*(M\d+)", plain, flags=re.I)
    notes = []
    if disco:
        medida = re.sub(r"(\d+)\s*mm", r"\1 mm", disco.group(1), flags=re.I)
        notes.append(f"Diámetro del disco {medida}.")
    if eje:
        notes.append(f"Eje {eje.group(1)}.")
    return {
        "tension": tension,
        "velocidad": f"{speed.group(1)} RPM" if speed else "",
        "observaciones": _notes(*notes),
    }


def _label(plain: str, start: str, following: str) -> str:
    match = re.search(re.escape(start) + r"\s*(.+?)\s*(?:" + following + r"|\||$)", plain, flags=re.I)
    if not match:
        return ""
    return " ".join(match.group(1).replace("•", " ").split())


def _specs_hamilton(plain: str) -> dict:
    power = re.search(r"SKU:\s*[A-Z0-9-]+\s+(\d+)\s*W", plain, flags=re.I)
    tension = _label(plain, "Tensión nominal:", r"Frecuencia")
    frecuencia = _label(plain, "Frecuencia:", r"Velocidad")
    velocidad = _label(plain, "Velocidad sin carga:", r"Tasa de impactos")
    impactos = _label(plain, "Tasa de impactos:", r"Mandril")
    mandril = _label(plain, "Mandril:", r"Regulador|Botón|Cable|$")
    notes = []
    if mandril:
        notes.append(f"Mandril {mandril.rstrip('.')}.")
    if impactos:
        notes.append(f"Tasa de impactos {impactos.rstrip('.')}.")
    return {
        "potencia": f"{power.group(1)} W" if power else "",
        "tension": tension,
        "frecuencia": frecuencia,
        "velocidad": velocidad,
        "observaciones": _notes(*notes),
    }


def _specs_einhell(plain: str) -> dict:
    match = re.search(
        r"Di[aá]metro m[aá]ximo de disco\s+(\d+\s*mm)\s+Peso del producto\s+([\d.]+\s*kg)\s+Potencia\s+(\d+\s*W)\s+"
        r"Profundidad m[aá]xima de corte\s+\d+\s*mm\s+Tipo de motor\s+(.+?)\s+Velocidad en vac[ií]o m[aá]x\.\s+"
        r"(\d+)\s*min\^-1\s+Voltaje del motor\s+(\d+\s*V)",
        plain,
        flags=re.I,
    )
    if not match:
        return {}
    notes = [
        f"Diámetro máximo de disco {match.group(1)}.",
        f"Peso {match.group(2)}.",
        f"{match.group(4).strip()}.",
    ]
    if re.search(r"clase de equivalencia de cable", plain, flags=re.I):
        notes.append("La ficha publica esa potencia junto a la clase de equivalencia de cable.")
    return {
        "potencia": match.group(3).upper().replace("W", " W").replace("  ", " "),
        "velocidad": f"{match.group(5)} rpm",
        "tension": match.group(6).upper().replace("V", " V").replace("  ", " "),
        "observaciones": _notes(*notes),
    }


def _specs_black(plain: str, title: str) -> dict:
    power = _watts(re.search(r"motor de\s+([\d.,]+)\s*W", plain, flags=re.I))
    notes = []
    if re.search(r"7\s*[”\"″]", title):
        notes.append("Disco 7 pulgadas.")
    if re.search(r"Empuñadura lateral de 3 posiciones", plain, flags=re.I):
        notes.append("Empuñadura lateral de 3 posiciones.")
    return {"potencia": power, "observaciones": _notes(*notes)}


def _leer(kind: str, page_url: str, page: str, token: str, commercial: str, specs: dict, image: str) -> dict:
    titulo = _title(page, token)
    host = httpx.URL(page_url).host or ""
    manuals = _pdfs(page, host) if host else []
    return _armar(kind, page_url, titulo, specs, _documentos(titulo, page_url, image, manuals), commercial, token)


def _get(client: httpx.Client, url: str, params=None) -> httpx.Response:
    response = client.get(url, params=params)
    response.raise_for_status()
    return response


def _makita(client, model_name, commercial, token) -> dict:
    query = (commercial or model_name or "").strip()
    response = _get(client, MAKITA_API, {"search": query, "per_page": 10, "_fields": "link,slug,title"})
    hits = []
    for item in response.json() if response.headers.get("content-type", "").startswith("application/json") else []:
        if not isinstance(item, dict):
            continue
        link = str(item.get("link") or "")
        title = ""
        raw_title = item.get("title")
        if isinstance(raw_title, dict):
            title = str(raw_title.get("rendered") or "")
        if link:
            hits.append((link, f"{title} {item.get('slug') or ''}"))
    for link, label in hits:
        if not _bounded(_alnum(label), token) and not _url_matches(link, token):
            page = _get(client, link)
            if not _bounded(_alnum(_plain_html(page.text)), token):
                continue
        else:
            page = _get(client, link)
        plain = _plain_html(page.text)
        if not _bounded(_alnum(plain), token) and not _url_matches(str(page.url), token):
            continue
        image = _image(page.text, r"https://makita\.com\.ar/wp-content/uploads/\d{4}/\d{2}/[^\"'\s]+", token, "page-title")
        return _leer("makita", str(page.url), page.text, token, commercial, _specs_makita(plain), image)
    return _no_encontro("makita")


def _desde_sitemap(client, index_url: str, token: str, solo_productos: bool = False) -> list[str]:
    first = client.get(index_url)
    if first.status_code >= 400:
        return []
    pending = _locs(first.text)
    pages = []
    maps = []
    for url in pending:
        if url.lower().endswith(".xml"):
            if not solo_productos or "product" in url.lower():
                maps.append(url)
            continue
        if _url_matches(url, token):
            pages.append(url)
    if pages:
        return pages
    for url in maps:
        sub = client.get(url)
        if sub.status_code >= 400:
            continue
        for loc in _locs(sub.text):
            if loc.lower().endswith(".xml"):
                continue
            if _url_matches(loc, token):
                pages.append(loc)
        if pages:
            break
    return pages


def _dewalt(client, model_name, commercial, token) -> dict:
    pages = _desde_sitemap(client, DEWALT_SITEMAP, token)
    if not pages:
        return _no_encontro("dewalt")
    page = _get(client, pages[0])
    plain = _plain_html(page.text)
    title = _title(page.text, token)
    image = _image(page.text, r"https://assets\.dewalt\.com\.ar/[^\"'\s]+?\.jpg")
    return _leer("dewalt", str(page.url), page.text, token, commercial, _specs_dewalt(plain, title), image)


def _dowen(client, model_name, commercial, token) -> dict:
    query = (commercial or model_name or "").strip()
    response = _get(client, DOWEN_SEARCH, {"query": query})
    hrefs = []
    for href in re.findall(r'href="([^"]+)"', response.text):
        if "/producto/" in href and _url_matches(href, token):
            hrefs.append(href.split("?")[0])
    if not hrefs:
        return _no_encontro("dowen")
    hrefs.sort(key=lambda href: (0 if _alnum(href.split("/")[-1]) == token else 1, len(href)))
    url = hrefs[0] if hrefs[0].startswith("http") else f"https://dowenpagioweb.com.ar{hrefs[0]}"
    page = _get(client, url)
    plain = _plain_html(page.text)
    image = _image(page.text, r"https://cdn\.prod\.website-files\.com/[^\"'\s]+\.webp", token)
    return _leer("dowen", str(page.url), page.text, token, commercial, _specs_dowen(plain), image)


def _hamilton(client, model_name, commercial, token) -> dict:
    pages = _desde_sitemap(client, HAMILTON_SITEMAP, token, solo_productos=True)
    if not pages:
        alt = client.get(HAMILTON_SITEMAP_ALT)
        if alt.status_code < 400:
            pages = [url for url in _locs(alt.text) if _url_matches(url, token)]
    if not pages:
        return _no_encontro("hamilton")
    page = _get(client, pages[0])
    plain = _plain_html(page.text)
    image = _image(page.text, r"https://hamilton\.com\.ar/wp-content/uploads/\d{4}/\d{2}/[^\"'\s]+", token)
    return _leer("hamilton", str(page.url), page.text, token, commercial, _specs_hamilton(plain), image)


def _einhell_pagina(client, number: str):
    response = client.get(EINHELL_PRODUCT.format(code=number))
    if response.status_code >= 400:
        return None
    plain = _plain_html(response.text)
    if not _bounded(_alnum(plain), number):
        return None
    if not re.search(r"art[ií]culo|voltaje del motor|di[aá]metro m[aá]ximo", plain, flags=re.I):
        return None
    return response


def _einhell(client, model_name, commercial, token) -> dict:
    response = None
    if token.isdigit():
        response = _einhell_pagina(client, token)
    if response is None:
        pages = _desde_sitemap(client, EINHELL_SITEMAP, token)
        if not pages:
            return _no_encontro("einhell")
        response = _get(client, pages[0])
    plain = _plain_html(response.text)
    image = _image(response.text, r"https://d2c5rvsfjg2eub\.cloudfront\.net/image/[^\"'\s]+", reject="hero")
    return _leer("einhell", str(response.url), response.text, token, commercial, _specs_einhell(plain), image)


def _black(client, model_name, commercial, token) -> dict:
    query = (commercial or model_name or "").strip()
    response = _get(client, BD_SEARCH, {"search": query})
    paths = []
    for href in re.findall(r'about="([^"]+)"', response.text):
        if _url_matches(href, token):
            paths.append(href.split("?")[0])
    if not paths:
        return _no_encontro("blackdecker")
    paths.sort(key=lambda href: (0 if _alnum(href.split("/")[2] if href.count("/") >= 2 else href) == token else 1, len(href)))
    url = paths[0] if paths[0].startswith("http") else f"{BD_ORIGIN}{paths[0]}"
    page = _get(client, url)
    plain = _plain_html(page.text)
    title = _title(page.text, token)
    image = _image(page.text, r"https://bynder\.sbdinc\.com/[^\"'\s]+", reject="fallback")
    return _leer("blackdecker", str(page.url), page.text, token, commercial, _specs_black(plain, title), image)


_LECTORES = {
    "makita": _makita,
    "dewalt": _dewalt,
    "dowen": _dowen,
    "hamilton": _hamilton,
    "einhell": _einhell,
    "blackdecker": _black,
}


def proponer_otra(brand: str, model_name: str, commercial: str = "") -> dict:
    kind = marca_fuente(brand)
    if kind == "bosch" or not kind:
        return {
            "error": f"No hay ficha pública conectada para {brand}.",
            "documentos": [],
        }
    tokens = _tokens(model_name, commercial)
    if not tokens:
        return _vacia(kind)
    with _client() as client:
        last = _no_encontro(kind)
        for token in tokens:
            last = _LECTORES[kind](client, model_name, commercial, token)
            if not last.get("error"):
                return last
        return last


def ficha_a_despiece(ficha: dict, tension: str) -> dict:
    fuente = (ficha.get("fuente") or {}).get("titulo") or ""
    if ficha.get("error"):
        return {
            "fuente": fuente,
            "consulta": "",
            "productos": [],
            "error": ficha["error"],
            "solo_ficha": False,
        }
    manuals = [item for item in ficha.get("documentos") or [] if item.get("kind") == "manual_usuario"]
    fotos = [item for item in ficha.get("documentos") or [] if item.get("kind") == "foto"]
    mencionadas = sorted({match.group(1) for match in re.finditer(r"\b(\d{2,3})\s*v\b", ficha.get("tension") or "", flags=re.I)})
    pedidas = sorted({match.group(1) for match in re.finditer(r"\b(\d{2,3})\s*v\b", tension or "", flags=re.I)})
    rejects = bool(pedidas) and bool(mencionadas) and not set(pedidas).issubset(mencionadas)
    if rejects:
        return {
            "fuente": fuente,
            "consulta": ficha.get("url") or "",
            "productos": [],
            "error": f"{fuente} publicó este modelo, pero no con la tensión cargada.",
            "solo_ficha": False,
        }
    return {
        "fuente": fuente,
        "consulta": ficha.get("url") or "",
        "productos": [{
            "titulo": ficha.get("titulo") or "",
            "url": ficha.get("url") or "",
            "imagen": fotos[0]["url"] if fotos else "",
            "manuales": [{"url": item["url"], "nombre": item["titulo"]} for item in manuals],
            "tension_confirmada": bool(pedidas) and set(pedidas).issubset(mencionadas),
            "tensiones": mencionadas,
        }],
        "error": "",
        "solo_ficha": not manuals,
    }
