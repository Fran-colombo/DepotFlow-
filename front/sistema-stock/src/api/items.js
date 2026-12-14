import { apiFetch } from "./client";
import { formatISO } from "date-fns";

export const getItems = (filters = {}, page = 1, pageSize = 10) => {
  const params = {
    name: filters.name || undefined,
    category: filters.category || undefined,
    shed_id: filters.shed || undefined,
    zone_id: filters.zone || undefined,
    page: page,
    page_size: pageSize,
  };
  return apiFetch("/", {
    method: "GET",
    params: params,
  });
};

export async function getAllItems(filters = {}) {
  const pageSize = 100;
  const all = [];
  let page = 1;
  let hasNext = true;

  while (hasNext) {
    const res = await getItems(filters, page, pageSize);
    all.push(...(res.data || []));
    hasNext = Boolean(res.pagination?.has_next);
    page += 1;
    if (page > 200) break;
  }

  return all;
}

export async function searchItems(name) {
  return apiFetch(`/search?name=${encodeURIComponent(name)}`);
}

export async function getItemById(itemId) {
  return apiFetch(`/items/${itemId}`);
}

export async function getItemObservations(itemId) {
  return apiFetch(`/api/observations/item/${itemId}`);
}

export async function addObservation(itemId, description, observedBy = "", unitId = null) {
  return apiFetch(`/api/observations/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      item_id: itemId,
      description,
      ...(observedBy?.trim() && { observed_by: observedBy.trim() }),
      ...(unitId ? { unit_id: unitId } : {}),
    }),
  });
}

export function getUnitObservations(unitId) {
  return apiFetch(`/api/observations/unit/${unitId}`);
}

export async function updateObservation(observationId, description, observedBy = "") {
  return apiFetch(`/api/observations/${observationId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      description,
      observed_by: observedBy?.trim() || null,
    }),
  });
}


export async function retirarItem(data) {
  return apiFetch("/historical/retirar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },  
    body: JSON.stringify(data),
  });
}


export async function devolverItem(data) {
  return apiFetch(`/historical/devolver`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(data),
  });
}

export function listViajes({ person, place, direction, day } = {}) {
  return apiFetch("/historical/viajes", {
    params: {
      person: person || undefined,
      place: place || undefined,
      direction: direction || undefined,
      day: day || undefined,
    },
  });
}

export function createViaje(data) {
  return apiFetch("/historical/viajes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function addViajeLines(viajeId, lines) {
  return apiFetch(`/historical/viajes/${viajeId}/lineas`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lines }),
  });
}

export async function noVolvioItem(data) {
  return apiFetch("/historical/no-volvio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function closeUnplaced(data) {
  return apiFetch("/historical/sin-ubicar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function getPendingPlaces(itemId) {
  return apiFetch(`/historical/pending-places/${itemId}`, {
    method: "GET",
  });
}

export async function getHistorialPlaces() {
  return apiFetch("/historical/places", {
    method: "GET",
  });
}

export async function trasladarItem(data) {
  return apiFetch("/historical/trasladar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}
export async function createItem(data) {
  return apiFetch("/", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: data.name,
      description: data.description,
      quantity: data.quantity,
      category: data.category,
      shed_id: data.shed_id,
      zone_id: data.zone_id,
      track_units: data.track_units !== false,
      inner_quantity: Boolean(data.inner_quantity),
      codes: data.codes && data.codes.length ? data.codes : undefined,
      ...(data.code_prefix ? { code_prefix: data.code_prefix } : {}),
      ...(data.aliases ? { aliases: data.aliases } : {}),
      ...(data.stock_entry ? { stock_entry: data.stock_entry } : {}),
      ...(data.entry_note ? { entry_note: data.entry_note } : {}),
      ...(data.entry_person ? { entry_person: data.entry_person } : {}),
    }),
  });
}


export async function updateItem(item_id, data) {
  return apiFetch(`/items/by-id/${item_id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(data),
  });
}

export async function getHistorial() {
  return apiFetch("/historical/");
}

export async function getPendientes(filters = {}, page = 1, pageSize = 10) {
  const params = {
    person_who_took: filters.personWhoTook || undefined,
    place: filters.place || undefined,
    item_name: filters.itemName || undefined,
    page,
    page_size: pageSize,
  };

  return apiFetch("/historical/pending", {
    method: "GET",
    params,
  });
}

export const getFilteredHistorial = async (filters = {}, page = 1, pageSize = 10) => {
  const params = {
    item_name: filters.itemName || undefined,
    item_id: filters.itemId || undefined,
    item_ids: filters.itemIds?.length ? filters.itemIds : undefined,
    user_name: filters.userName || undefined,
    place: filters.place || undefined,
    person_who_took: filters.personWhoTook || undefined,
    action: filters.action || undefined,
    item_category: filters.category || undefined,
    shedId: filters.shed || undefined,
    date_from: filters.showAll ? undefined : (filters.dateFrom || undefined),
    date_to: filters.showAll ? undefined : (filters.dateTo || undefined),
    include_hidden: filters.includeHidden || filters.showAll || undefined,
    page: page,
    page_size: pageSize,
  };

  return apiFetch("/historical/", {
    method: "GET",
    params: params,
  });
};

async function downloadExcelBlob(response, fallbackName) {
  if (!response.ok) {
    let message = "Error al descargar el archivo";
    try {
      const errorData = await response.json();
      message = errorData.detail || message;
    } catch {
      const errorText = await response.text();
      message = errorText || message;
    }
    throw new Error(typeof message === "string" ? message : "Error al descargar el archivo");
  }

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
  const filename = match ? match[1].replace(/['"]/g, "") : fallbackName;

  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

export async function downloadImportTemplate() {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const response = await fetch(base + "/items/import/template", {
    method: "GET",
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });

  await downloadExcelBlob(response, "plantilla_carga_inventario.xlsx");
}

export async function exportTransferChecklist(items) {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const payload = Array.isArray(items) && items.length && typeof items[0] === "object"
    ? { items }
    : { item_ids: items };
  const response = await fetch(base + "/items/export/traslado", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(payload),
  });

  await downloadExcelBlob(response, "traslado_stock.xlsx");
}

export async function importItemsUpdateExcel(file) {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(base + "/items/import/update", {
    method: "POST",
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: formData,
  });

  if (!response.ok) {
    let message = "Error al actualizar el archivo";
    try {
      const errorData = await response.json();
      message = errorData.detail || message;
    } catch {
      const errorText = await response.text();
      message = errorText || message;
    }
    throw new Error(typeof message === "string" ? message : "Error al actualizar el archivo");
  }

  return response.json();
}

export function getItemImageUrl(item) {
  if (!item?.has_image) return null;
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const version = encodeURIComponent(item.image_filename || "1");
  return `${base}/items/${item.id}/image?v=${version}`;
}

export async function uploadItemImage(itemId, file) {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(`${base}/items/${itemId}/image`, {
    method: "POST",
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: formData,
  });

  if (!response.ok) {
    let message = "Error al guardar la imagen";
    try {
      const errorData = await response.json();
      message = errorData.detail || message;
    } catch {
      const errorText = await response.text();
      message = errorText || message;
    }
    throw new Error(typeof message === "string" ? message : "Error al guardar la imagen");
  }

  return response.json();
}

export async function deleteItemImage(itemId) {
  return apiFetch(`/items/${itemId}/image`, {
    method: "DELETE",
  });
}

export async function importItemsExcel(file) {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(base + "/items/import", {
    method: "POST",
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: formData,
  });

  if (!response.ok) {
    let message = "Error al importar el archivo";
    try {
      const errorData = await response.json();
      message = errorData.detail || message;
    } catch {
      const errorText = await response.text();
      message = errorText || message;
    }
    throw new Error(typeof message === "string" ? message : "Error al importar el archivo");
  }

  return response.json();
}

export async function generarRemito(historyIds) {
  const token = localStorage.getItem("authToken");

  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const response = await fetch(base + "/historical/remito", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(historyIds),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(errorText || "Error al generar remito");
  }

  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);
  window.open(url);
}

export async function deleteProduct(params) {
  return apiFetch("/", {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${localStorage.getItem("authToken")}`,
    },
    body: JSON.stringify({
      ...params,
      date: params.date || formatISO(new Date()),
    }),
  });
}

export async function getItemDetails(itemId) {
  try {
    const data = await apiFetch(`/items/${itemId}`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${localStorage.getItem("authToken")}`,
      },
    });

    return {
      ...data.item,
      metadata: data.metadata,
      relations: data.relations,
    };
  } catch (error) {
    console.error("Error en getItemDetails:", error);
    throw error;
  }
}

export async function getDeletedItems({ name = "", category = "", year = "", month = "", page = 1, pageSize = 10 }) {
  const params = {
    name: name || undefined,
    category: category || undefined,
    page,
    page_size: pageSize,
  };

  if (year || month) {
    const from = new Date(`${year || "2000"}-${month || "01"}-01T00:00:00`);
    const to = new Date(from);
    to.setMonth(from.getMonth() + 1);
    params.from = from.toISOString();
    params.to = to.toISOString();
  }

  return apiFetch("/deleted-items", {
    method: "GET",
    params,
  });
}

export function getNextCodes(count, prefix) {
  return apiFetch("/units/next-codes", {
    params: { count, ...(prefix ? { prefix } : {}) },
  });
}

export function suggestPrefix(name) {
  return apiFetch("/units/suggest-prefix", {
    params: { name },
  });
}

export function getUnitByCode(code) {
  return apiFetch(`/units/by-code/${encodeURIComponent(code)}`);
}

export function getItemUnits(itemId, status = "all") {
  return apiFetch(`/items/${itemId}/units`, {
    params: { status },
  });
}

export function addPiece(itemId, data) {
  return apiFetch(`/items/${itemId}/pieces`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function moveUnitSubcategory(itemId, unitId, data) {
  return apiFetch(`/items/${itemId}/units/${unitId}/subcategory`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function setUnitDepotZones(unitId, places) {
  return apiFetch(`/units/${unitId}/zones`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ places }),
  });
}

export function updateUnitProfile(unitId, data) {
  return apiFetch(`/units/${unitId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function updateItemAliases(itemId, aliases) {
  return apiFetch(`/items/${itemId}/aliases`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aliases }),
  });
}

export function updateItemProfile(itemId, data) {
  return apiFetch(`/items/${itemId}/profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function updateItemCounting(itemId, data) {
  return apiFetch(`/items/${itemId}/counting`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function identifyItem(itemId, prefix) {
  return apiFetch(`/items/${itemId}/identify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefix }),
  });
}

function pieceParams(q, options) {
  const params = new URLSearchParams();
  const text = (q || "").trim();
  if (text) params.set("q", text);
  if (options.broken) params.set("broken", "true");
  if (options.withoutImage) params.set("without_image", "true");
  if (options.unlabeled) params.set("unlabeled", "true");
  if (options.identityPending) params.set("identity_pending", "true");
  if (options.situation) params.set("situation", options.situation);
  if (options.obra) params.set("obra", options.obra);
  if (options.category) params.set("category", options.category);
  if (options.shedId) params.set("shed_id", String(options.shedId));
  if (options.family) params.set("family", options.family);
  return params;
}

export async function sharePiecesCatalog(ids) {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const response = await fetch(`${base}/units/catalog`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ ids }),
  });
  await downloadExcelBlob(response, "piezas.pdf");
}

export async function exportPieces(q = "", options = {}) {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const params = pieceParams(q, options);
  const response = await fetch(`${base}/units/export?${params.toString()}`, {
    method: "GET",
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });
  await downloadExcelBlob(response, "piezas.xlsx");
}

export function setUnitLabeled(unitId, labeled) {
  return apiFetch(`/units/${unitId}/labeled`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ labeled }),
  });
}

export function transformUnit(unitId, data) {
  return apiFetch(`/units/${unitId}/transform`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function discardUnit(unitId, data) {
  return apiFetch(`/units/${unitId}/discard`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function listRepuestos(q = "", status = "", options = {}) {
  const params = new URLSearchParams();
  const text = (q || "").trim();
  if (text) params.set("q", text);
  if (status) params.set("status", status);
  const marca = (options.marca || "").trim();
  const place = (options.place || "").trim();
  if (marca) params.set("marca", marca);
  if (place) params.set("place", place);
  const page = Number(options.page) > 0 ? Number(options.page) : 1;
  const pageSize = Number(options.pageSize) > 0 ? Number(options.pageSize) : 12;
  params.set("page", String(page));
  params.set("page_size", String(pageSize));
  return apiFetch(`/repuestos?${params.toString()}`);
}

export function markRepuestoUsed(repuestoId) {
  return apiFetch(`/repuestos/${repuestoId}/usar`, { method: "POST" });
}

export function createRepuesto(data) {
  return apiFetch("/repuestos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function updateRepuesto(repuestoId, data) {
  return apiFetch(`/repuestos/${repuestoId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function searchPieces(q = "", options = {}, page = 1, pageSize = 20) {
  const params = pieceParams(q, options);
  params.set("page", String(page));
  params.set("page_size", String(pageSize));
  return apiFetch(`/units?${params.toString()}`);
}

export function getPiecePlaces() {
  return apiFetch("/units/places");
}

export function getUnitImageUrl(unit) {
  if (!unit?.has_image) return null;
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const version = encodeURIComponent(unit.image_filename || "1");
  return `${base}/units/${unit.id}/image?v=${version}`;
}

export function unitPhotoUrl(unitId, photo) {
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const version = encodeURIComponent(photo?.filename || photo?.id || "1");
  return `${base}/units/${unitId}/photos/${photo.id}?v=${version}`;
}

export function listUnitPhotos(unitId) {
  return apiFetch(`/units/${unitId}/photos`);
}

export function deleteUnitPhoto(unitId, photoId) {
  return apiFetch(`/units/${unitId}/photos/${photoId}`, { method: "DELETE" });
}

export async function uploadUnitImage(unitId, file) {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const formData = new FormData();
  formData.append("file", file);
  const response = await fetch(`${base}/units/${unitId}/image`, {
    method: "POST",
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: formData,
  });
  if (!response.ok) {
    let message = "No se pudo cargar la imagen";
    try {
      const data = await response.json();
      message = data.detail || message;
    } catch {
      /* ignore */
    }
    throw new Error(typeof message === "string" ? message : "No se pudo cargar la imagen");
  }
  return response.json();
}

export function deleteUnitImage(unitId) {
  return apiFetch(`/units/${unitId}/image`, { method: "DELETE" });
}
