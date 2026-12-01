import { apiFetch } from "./client";

export function getReports() {
  return apiFetch("/admin/reports");
}

export function getReportSubcategories() {
  return apiFetch("/admin/reports/subcategories");
}

export function createReport(data) {
  return apiFetch("/admin/reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function updateReport(reportId, data) {
  return apiFetch(`/admin/reports/${reportId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deleteReport(reportId) {
  return apiFetch(`/admin/reports/${reportId}`, { method: "DELETE" });
}

export function sendReportNow(reportId) {
  return apiFetch(`/admin/reports/${reportId}/send`, { method: "POST" });
}

export function getConsumoReport({ itemId, dateFrom, dateTo } = {}) {
  return apiFetch("/admin/reports/analisis/consumo", {
    params: {
      item_id: itemId,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
    },
  });
}

export function getMovimientosReport({ dateFrom, dateTo } = {}) {
  return apiFetch("/admin/reports/analisis/movimientos", {
    params: {
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
    },
  });
}

export function getStockBajoReport(threshold = 0) {
  return apiFetch("/admin/reports/analisis/stock-bajo", {
    params: { threshold },
  });
}

export function getPendientesReport(obra) {
  return apiFetch("/admin/reports/analisis/pendientes", {
    params: { obra: obra || undefined },
  });
}

export function getInventarioReport() {
  return apiFetch("/admin/reports/analisis/inventario");
}

export async function downloadInventarioExcel() {
  const token = localStorage.getItem("authToken");
  const base = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
  const response = await fetch(`${base}/admin/reports/analisis/inventario/excel`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    let message = "No se pudo exportar el inventario";
    try {
      const errorData = await response.json();
      message = errorData.detail || message;
    } catch {
      const text = await response.text();
      if (text) message = text;
    }
    throw new Error(typeof message === "string" ? message : "No se pudo exportar el inventario");
  }
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
  const filename = match ? match[1].replace(/['"]/g, "") : "inventario.xlsx";
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}
