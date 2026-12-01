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
