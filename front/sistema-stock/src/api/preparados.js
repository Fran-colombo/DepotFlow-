import { apiFetch } from "./client";

export function listPreparados(status = "ready") {
  return apiFetch("/preparados", {
    params: { status },
  });
}

export function countPreparados() {
  return apiFetch("/preparados/count");
}

export function createPreparado(data) {
  return apiFetch("/preparados", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      place: data.place,
      name: data.name || undefined,
      pickup_person: data.pickup_person || undefined,
      note: data.note || undefined,
      lines: (data.lines || []).map((line) => ({
        itemId: line.itemId,
        quantity: line.quantity || 1,
        code: line.code || undefined,
        unitId: line.unitId || undefined,
        label: line.label || undefined,
      })),
    }),
  });
}

export function updatePreparado(tripId, data) {
  return apiFetch(`/preparados/${tripId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      place: data.place || undefined,
      name: data.name,
      pickup_person: data.pickup_person,
      note: data.note,
      lines: Array.isArray(data.lines)
        ? data.lines.map((line) => ({
            itemId: line.itemId,
            quantity: line.quantity || 1,
            code: line.code || undefined,
            unitId: line.unitId || undefined,
            label: line.label || undefined,
          }))
        : undefined,
    }),
  });
}

export function retirarPreparado(tripId, data = {}) {
  return apiFetch(`/preparados/${tripId}/retirar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function deshacerPreparado(tripId) {
  return apiFetch(`/preparados/${tripId}/deshacer`, { method: "POST" });
}
