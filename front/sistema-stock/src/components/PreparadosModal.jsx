import { useEffect, useMemo, useState } from "react";
import {
  countPreparados,
  createPreparado,
  deshacerPreparado,
  listPreparados,
  retirarPreparado,
} from "../api/preparados";
import { getObras } from "../api/obras";
import ObraPicker from "./ObraPicker";
import PersonPicker from "./PersonPicker";
import NumberInput from "./NumberInput";
import FeedbackModal from "./FeedbackModal";

const emptyDraft = () => ({
  place: "",
  pickup_person: "",
  note: "",
  lines: [],
});

const PreparadosModal = ({
  isOpen,
  onClose,
  draftLines = [],
  onDraftConsumed,
  onChanged,
}) => {
  const [tab, setTab] = useState("lista");
  const [obras, setObras] = useState([]);
  const [trips, setTrips] = useState([]);
  const [readyCount, setReadyCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [draft, setDraft] = useState(emptyDraft());
  const [confirmId, setConfirmId] = useState(null);
  const [confirmPerson, setConfirmPerson] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [listRes, countRes] = await Promise.all([
        listPreparados("ready"),
        countPreparados(),
      ]);
      setTrips(Array.isArray(listRes?.data) ? listRes.data : []);
      setReadyCount(Number(countRes?.ready_count || listRes?.ready_count || 0));
    } catch (err) {
      setError(err.message || "No se pudieron cargar los preparados");
      setTrips([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    getObras()
      .then((data) => setObras(Array.isArray(data) ? data : []))
      .catch(() => setObras([]));
    load();
    return undefined;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (Array.isArray(draftLines) && draftLines.length > 0) {
      setDraft((current) => {
        const nextLines = [...current.lines];
        draftLines.forEach((line) => {
          const key = `${line.itemId}:${line.code || ""}:${line.unitId || ""}`;
          const existing = nextLines.find(
            (row) => `${row.itemId}:${row.code || ""}:${row.unitId || ""}` === key
          );
          if (existing && !line.code && !line.unitId) {
            existing.quantity = Number(existing.quantity || 0) + Number(line.quantity || 1);
          } else if (!existing) {
            nextLines.push({
              itemId: line.itemId,
              quantity: Number(line.quantity || 1),
              code: line.code || "",
              unitId: line.unitId || null,
              label: line.label || "",
            });
          }
        });
        return { ...current, lines: nextLines };
      });
      setTab("armar");
      onDraftConsumed?.();
    }
  }, [isOpen, draftLines, onDraftConsumed]);

  const confirmTrip = useMemo(
    () => trips.find((trip) => trip.id === confirmId) || null,
    [trips, confirmId]
  );

  if (!isOpen) return null;

  const removeLine = (index) => {
    setDraft((current) => ({
      ...current,
      lines: current.lines.filter((_, rowIndex) => rowIndex !== index),
    }));
  };

  const saveDraft = async () => {
    if (!draft.place.trim()) {
      setError("Elegí la obra");
      return;
    }
    if (!draft.lines.length) {
      setError("Agregá al menos un producto o pieza");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await createPreparado(draft);
      setDraft(emptyDraft());
      setFeedback({ type: "success", message: "Quedó preparado." });
      setTab("lista");
      await load();
      onChanged?.();
    } catch (err) {
      setError(err.message || "No se pudo preparar");
    } finally {
      setSaving(false);
    }
  };

  const undo = async (tripId) => {
    if (!window.confirm("¿Deshacer este preparado? El stock vuelve a quedar disponible.")) return;
    setSaving(true);
    setError("");
    try {
      await deshacerPreparado(tripId);
      await load();
      onChanged?.();
      setFeedback({ type: "success", message: "Se deshizo el preparado." });
    } catch (err) {
      setError(err.message || "No se pudo deshacer");
    } finally {
      setSaving(false);
    }
  };

  const startConfirm = (trip) => {
    setConfirmId(trip.id);
    setConfirmPerson(trip.pickup_person || "");
    setError("");
  };

  const applyConfirm = async () => {
    if (!confirmId) return;
    if (!confirmPerson.trim()) {
      setError("Indicá quién lo retira");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await retirarPreparado(confirmId, { pickup_person: confirmPerson.trim() });
      setConfirmId(null);
      setConfirmPerson("");
      setFeedback({ type: "success", message: "Se retiró el preparado." });
      await load();
      onChanged?.();
    } catch (err) {
      setError(err.message || "No se pudo retirar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        className="modal show d-block fade"
        tabIndex="-1"
        style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1070 }}
        onClick={() => {
          if (!saving) onClose();
        }}
      >
        <div
          className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="modal-content">
            <div className="modal-header">
              <div>
                <h5 className="modal-title mb-0">Preparados para retirar</h5>
                <div className="small text-secondary">
                  {readyCount} listo{readyCount === 1 ? "" : "s"}
                </div>
              </div>
              <button type="button" className="btn-close" disabled={saving} onClick={onClose} aria-label="Cerrar" />
            </div>
            <div className="modal-body">
              <div className="d-flex flex-wrap gap-2 mb-3">
                <button
                  type="button"
                  className={`btn btn-sm ${tab === "lista" ? "btn-primary" : "btn-outline-primary"}`}
                  onClick={() => setTab("lista")}
                >
                  Listos
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${tab === "armar" ? "btn-primary" : "btn-outline-primary"}`}
                  onClick={() => setTab("armar")}
                >
                  Armar carrito ({draft.lines.length})
                </button>
              </div>

              {error && <div className="alert alert-danger py-2">{error}</div>}

              {tab === "armar" ? (
                <>
                  <p className="text-secondary small">
                    La obra se elige ahora. Quién lo busca puede quedar vacío y completarse al retirar.
                    Al preparar, el stock queda reservado hasta retirar o deshacer.
                  </p>
                  <div className="mb-3">
                    <label className="form-label">Obra</label>
                    <ObraPicker
                      obras={obras}
                      value={draft.place}
                      onChange={(place) => setDraft({ ...draft, place })}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Quién lo busca (opcional)</label>
                    <PersonPicker
                      value={draft.pickup_person}
                      onChange={(pickup_person) => setDraft({ ...draft, pickup_person })}
                      disabled={saving}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Nota (opcional)</label>
                    <input
                      className="form-control"
                      value={draft.note}
                      onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Líneas</label>
                    {draft.lines.length === 0 ? (
                      <div className="app-muted small">
                        Todavía no hay nada. Desde Productos o el detalle usá <strong>Agregar a preparado</strong>.
                      </div>
                    ) : (
                      <div className="vstack gap-2">
                        {draft.lines.map((line, index) => (
                          <div key={`${line.itemId}-${line.code}-${index}`} className="border rounded p-2">
                            <div className="d-flex justify-content-between gap-2">
                              <div>
                                <div className="fw-semibold">{line.label || line.code || `Ítem ${line.itemId}`}</div>
                                {line.code && <div className="small text-secondary">{line.code}</div>}
                              </div>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary"
                                disabled={saving}
                                onClick={() => removeLine(index)}
                              >
                                Quitar
                              </button>
                            </div>
                            {!line.code && !line.unitId && (
                              <div className="mt-2" style={{ maxWidth: 120 }}>
                                <NumberInput
                                  className="form-control form-control-sm"
                                  min="1"
                                  value={line.quantity}
                                  onChange={(e) => {
                                    const quantity = e.target.value;
                                    setDraft((current) => ({
                                      ...current,
                                      lines: current.lines.map((row, rowIndex) =>
                                        rowIndex === index ? { ...row, quantity } : row
                                      ),
                                    }));
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : loading ? (
                <div className="text-secondary">Cargando…</div>
              ) : trips.length === 0 ? (
                <div className="app-muted">No hay preparados listos.</div>
              ) : (
                <div className="vstack gap-2">
                  {trips.map((trip) => (
                    <div key={trip.id} className="border rounded p-3">
                      <div className="d-flex flex-wrap justify-content-between gap-2 mb-2">
                        <div>
                          <div className="fw-semibold">{trip.place}</div>
                          <div className="small text-secondary">
                            Preparó {trip.prepared_by}
                            {trip.pickup_person ? ` · Lo busca ${trip.pickup_person}` : " · Sin persona todavía"}
                            {" · "}
                            {trip.units_count} ítem{trip.units_count === 1 ? "" : "s"}
                          </div>
                          {trip.note && <div className="small">{trip.note}</div>}
                        </div>
                        <div className="d-flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="btn btn-sm btn-success"
                            disabled={saving}
                            onClick={() => startConfirm(trip)}
                          >
                            Retirar
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            disabled={saving}
                            onClick={() => undo(trip.id)}
                          >
                            Deshacer
                          </button>
                        </div>
                      </div>
                      <div className="small">
                        {(trip.lines || []).map((line) => (
                          <div key={line.id}>
                            {line.code ? `${line.code} · ${line.label}` : `${line.label} × ${line.quantity}`}
                          </div>
                        ))}
                      </div>
                      {confirmId === trip.id && (
                        <div className="border-top pt-2 mt-2">
                          <label className="form-label">Quién lo retira</label>
                          <PersonPicker value={confirmPerson} onChange={setConfirmPerson} disabled={saving} />
                          <div className="d-flex gap-2 mt-2">
                            <button type="button" className="btn btn-sm btn-success" disabled={saving} onClick={applyConfirm}>
                              {saving ? "Retirando…" : "Confirmar retiro"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              disabled={saving}
                              onClick={() => setConfirmId(null)}
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="modal-footer">
              {tab === "armar" ? (
                <>
                  <button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={onClose}>
                    Cerrar
                  </button>
                  <button type="button" className="btn btn-primary" disabled={saving} onClick={saveDraft}>
                    {saving ? "Guardando…" : "Dejar preparado"}
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={onClose}>
                  Cerrar
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      <FeedbackModal
        open={Boolean(feedback)}
        type={feedback?.type}
        message={feedback?.message}
        onClose={() => setFeedback(null)}
      />
      {confirmTrip ? null : null}
    </>
  );
};

export default PreparadosModal;
