import { noteActivity } from "../sessionActivity";

const SESSION_MSG_KEY = "authSessionMessage";

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === "function" ? handler : null;
}

export function takeSessionMessage() {
  try {
    const message = sessionStorage.getItem(SESSION_MSG_KEY) || "";
    if (message) sessionStorage.removeItem(SESSION_MSG_KEY);
    return message;
  } catch {
    return "";
  }
}

export function rememberSessionMessage(message) {
  try {
    if (message) sessionStorage.setItem(SESSION_MSG_KEY, message);
    else sessionStorage.removeItem(SESSION_MSG_KEY);
  } catch {
    /* ignore */
  }
}

/** Base del API: evita un VITE_API_URL=localhost quemado cuando el sitio se sirve en el dominio público. */
export function apiBase() {
  const configured = String(import.meta.env.VITE_API_URL || "/api").trim().replace(/\/$/, "");
  if (!configured || configured === "/api") return "/api";
  if (typeof window === "undefined") return configured;
  try {
    const absolute = new URL(configured, window.location.origin);
    const localHost = absolute.hostname === "localhost" || absolute.hostname === "127.0.0.1";
    const pageLocal =
      window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    if (localHost && !pageLocal) return "/api";
    if (absolute.origin === window.location.origin) {
      return `${absolute.pathname}`.replace(/\/$/, "") || "/api";
    }
    return configured;
  } catch {
    return configured.startsWith("/") ? configured : "/api";
  }
}

function formatDetail(detail) {
  if (detail == null) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === "string") return item;
        return item?.msg || item?.message || "";
      })
      .filter(Boolean)
      .join(" ");
  }
  if (typeof detail === "object") {
    return detail.msg || detail.message || "";
  }
  return String(detail);
}

export async function apiFetch(endpoint, options = {}) {
  const token = localStorage.getItem("authToken");
  const base = apiBase();
  let url = `${base}${endpoint}`;

  if (options.params) {
    const params = new URLSearchParams();
    Object.entries(options.params).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach((item) => {
          if (item !== undefined && item !== null && item !== "") params.append(key, item);
        });
        return;
      }
      if (value !== undefined && value !== "") {
        params.append(key, value);
      }
    });
    url += `?${params.toString()}`;
  }

  const headers = { ...(options.headers || {}) };
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(url, {
      method: options.method || "GET",
      headers,
      body: options.body,
    });
  } catch (err) {
    const error = new Error(
      err?.message?.includes("Failed to fetch")
        ? "No se pudo hablar con el servidor. Si entrás por HTTPS con puerto raro, el navegador puede estar yendo al 443 por HTTP/3."
        : (err?.message || "No se pudo hablar con el servidor"),
    );
    error.status = 0;
    throw error;
  }

  const isLogin = endpoint === "/login" || endpoint.startsWith("/login?");
  if (response.status === 401 && !isLogin && token) {
    rememberSessionMessage("La sesión se cerró (el servidor rechazó el token). Probá de nuevo; si sigue, usá la URL por IP o arreglá el puerto HTTPS en Caddy.");
    unauthorizedHandler?.();
  }

  if (!response.ok) {
    let message = "Error en la solicitud";
    const contentType = response.headers.get("content-type") || "";
    try {
      if (contentType.includes("application/json")) {
        const errorData = await response.json();
        message = formatDetail(errorData.detail) || errorData.message || message;
      } else {
        const text = await response.text();
        if (text) message = text;
      }
    } catch {
      /* keep default message */
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  const contentType = response.headers.get("content-type") || "";
  if (response.status === 204) {
    noteActivity();
    return null;
  }
  if (contentType.includes("application/json")) {
    const data = await response.json();
    noteActivity();
    return data;
  }
  const text = await response.text();
  noteActivity();
  return text;
}
