import { apiFetch } from "./client";

export function getMarcas() {
  return apiFetch("/api/catalog/brands");
}

export function createMarca(name) {
  return apiFetch("/api/catalog/brands", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export function deleteMarca(id) {
  return apiFetch(`/api/catalog/brands/${id}`, { method: "DELETE" });
}

export function getTipos() {
  return apiFetch("/api/catalog/types");
}

export function createTipo(name) {
  return apiFetch("/api/catalog/types", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export function getModelos(marcaId, tipoId) {
  const params = new URLSearchParams();
  if (marcaId) params.set("marca_id", marcaId);
  if (tipoId) params.set("tipo_id", tipoId);
  const query = params.toString();
  return apiFetch(`/api/catalog/machines${query ? `?${query}` : ""}`);
}

export function getModelo(id) {
  return apiFetch(`/api/catalog/machines/${id}`);
}

export function createModelo(data) {
  return apiFetch("/api/catalog/machines", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteModelo(id) {
  return apiFetch(`/api/catalog/machines/${id}`, { method: "DELETE" });
}

export function getVariante(id) {
  return apiFetch(`/api/catalog/variants/${id}`);
}

export function createVariante(data) {
  return apiFetch("/api/catalog/variants", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function updateVariante(id, data) {
  return apiFetch(`/api/catalog/variants/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteVariante(id) {
  return apiFetch(`/api/catalog/variants/${id}`, { method: "DELETE" });
}

export function getPropuesta(id) {
  return apiFetch(`/api/catalog/variants/${id}/propuesta`);
}

export function getParte(id) {
  return apiFetch(`/api/catalog/parts/${id}`);
}

export function createComponente(data) {
  return apiFetch("/api/catalog/components", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteComponente(id) {
  return apiFetch(`/api/catalog/components/${id}`, { method: "DELETE" });
}

export function createAplicacion(data) {
  return apiFetch("/api/catalog/applications", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function createAplicacionesBulk(data) {
  return apiFetch("/api/catalog/applications/bulk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function importBom(data) {
  return apiFetch("/api/catalog/import/bom", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function getComponentesModelo(modeloId) {
  return apiFetch(`/api/catalog/machines/${modeloId}/components`);
}

export function deleteAplicacion(id) {
  return apiFetch(`/api/catalog/applications/${id}`, { method: "DELETE" });
}

export function createMedicion(data) {
  return apiFetch("/api/catalog/measurements", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function createDocumento(data) {
  return apiFetch("/api/catalog/documents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function createZona(data) {
  return apiFetch("/api/catalog/zones", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function createCotizacion(data) {
  return apiFetch("/api/catalog/quotes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function createCompatibilidad(data) {
  return apiFetch("/api/catalog/compatibilities", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function updateCompatibilidad(id, data) {
  return apiFetch(`/api/catalog/compatibilities/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function buscarCatalogo(q) {
  return apiFetch(`/api/catalog/search?q=${encodeURIComponent(q || "")}`);
}

export function compararPieza(origenId) {
  return apiFetch(`/api/catalog/compatibility/compare?origen_id=${origenId}`);
}

export function buscarCompatibilidades(params) {
  const query = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value) query.set(key, value);
  });
  const text = query.toString();
  return apiFetch(`/api/catalog/compatibility/search${text ? `?${text}` : ""}`);
}
