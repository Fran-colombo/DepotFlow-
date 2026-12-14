import { apiFetch } from "./client";

const base = () => (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

async function upload(path, file) {
  const token = localStorage.getItem("authToken");
  const formData = new FormData();
  formData.append("file", file);
  const response = await fetch(`${base()}${path}`, {
    method: "POST",
    headers: { ...(token && { Authorization: `Bearer ${token}` }) },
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

export function getFicha(unitId) {
  return apiFetch(`/tecnica/unidades/${unitId}`);
}

export function saveFicha(unitId, data) {
  return apiFetch(`/tecnica/unidades/${unitId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function searchCatalog(q) {
  return apiFetch(`/tecnica/buscar?q=${encodeURIComponent(q || "")}`);
}

export function createModelo(data) {
  return apiFetch("/tecnica/modelos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function listEventos(unitId) {
  return apiFetch(`/tecnica/unidades/${unitId}/eventos`);
}

export function createEvento(unitId, data) {
  return apiFetch(`/tecnica/unidades/${unitId}/eventos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function uploadEventoFoto(eventoId, file) {
  return upload(`/tecnica/eventos/${eventoId}/fotos`, file);
}

export function eventoFotoUrl(eventoId, foto) {
  const version = encodeURIComponent(foto?.filename || foto?.id || "1");
  return `${base()}/tecnica/eventos/${eventoId}/fotos/${foto.id}?v=${version}`;
}

export function getDespiece(unitId) {
  return apiFetch(`/tecnica/unidades/${unitId}/despiece`);
}

export function sugerirIdentidad(data) {
  return apiFetch("/tecnica/sugerir-identidad", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data || {}),
  });
}

export function aplicarIdentidad(unitId, data) {
  return apiFetch(`/tecnica/unidades/${unitId}/aplicar-identidad`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data || {}),
  });
}

export function createComponente(modeloId, data) {
  return apiFetch(`/tecnica/modelos/${modeloId}/componentes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteComponente(componenteId) {
  return apiFetch(`/tecnica/componentes/${componenteId}`, { method: "DELETE" });
}

export function uploadDespiece(modeloId, file) {
  return upload(`/tecnica/modelos/${modeloId}/despiece`, file);
}

export function despieceUrl(modeloId) {
  return `${base()}/tecnica/modelos/${modeloId}/despiece`;
}

export function getEvaluacion(unitId) {
  return apiFetch(`/tecnica/unidades/${unitId}/evaluacion`);
}

export function createCotizacion(unitId, data) {
  return apiFetch(`/tecnica/unidades/${unitId}/cotizaciones`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function saveReglas(data) {
  return apiFetch("/tecnica/reglas", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function saveDecision(unitId, data) {
  return apiFetch(`/tecnica/unidades/${unitId}/decision`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function usarRepuestoTecnico(unitId, data) {
  return apiFetch(`/tecnica/unidades/${unitId}/usar-repuesto`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function usarArticuloTecnico(unitId, data) {
  return apiFetch(`/tecnica/unidades/${unitId}/usar-articulo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function crearSolicitud(unitId, data) {
  return apiFetch(`/tecnica/unidades/${unitId}/solicitudes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}
