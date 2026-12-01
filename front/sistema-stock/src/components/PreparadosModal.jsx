import { useEffect, useMemo, useState } from "react";
import {
  countPreparados,
  createPreparado,
  deshacerPreparado,
  listPreparados,
  retirarPreparado,
} from "../api/preparados";
import { getItemUnits } from "../api/items";
import { getObras } from "../api/obras";
import ObraPicker from "./ObraPicker";
import PersonPicker from "./PersonPicker";
import NumberInput from "./NumberInput";
import FeedbackModal from "./FeedbackModal";

const STORAGE_KEY = "preparados_drafts_v1";

const newDraft = () => ({
  id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  place: "",
  pickup_person: "",
  note: "",
  lines: [],
});

const loadStored = () => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { drafts: [], activeDraftId: null };
    const parsed = JSON.parse(raw);
    const drafts = Array.isArray(parsed?.drafts) ? parsed.drafts : [];
    return {
      drafts,
      activeDraftId: parsed?.activeDraftId || drafts[0]?.id || null,
    };
  } catch {
    return { drafts: [], activeDraftId: null };
  }
};

const persist = (drafts, activeDraftId) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ drafts, activeDraftId }));
  } catch {
    /* ignore quota */
  }
};

const lineKey = (line) => `${line.itemId}:${line.code || ""}:${line.unitId || ""}`;

const mergeLines = (currentLines, incoming) => {
  const next = [...currentLines];
  incoming.forEach((line) => {
    if (!line) return;
    const key = lineKey(line);
    const existing = next.find((row) => lineKey(row) === key);
    if (existing && !line.code && !line.unitId) {
      existing.quantity = Number(existing.quantity || 0) + Number(line.quantity || 1);
      if (line.label) existing.label = line.label;
    } else if (!existing) {
      next.push({
        itemId: line.itemId,
        quantity: Number(line.quantity || 1),
        code: line.code || "",
        unitId: line.unitId || null,
        label: line.label || "",
      });
    }
  });
  return next;
};

const PreparadosModal = ({
  isOpen,
  onClose,
  draftLines = [],
  onDraftConsumed,
  onChanged,
  initialTab = "lista",
  pickItem = null,
  onPickConsumed,
}) => {
  const stored = useMemo(() => loadStored(), [isOpen]);
  const [tab, setTab] = useState("lista");
  const [obras, setObras] = useState([]);
  const [trips, setTrips] = useState([]);
  const [readyCount, setReadyCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [drafts, setDrafts] = useState(stored.drafts);
  const [activeDraftId, setActiveDraftId] = useState(stored.activeDraftId);
  const [confirmId, setConfirmId] = useState(null);
  const [confirmPerson, setConfirmPerson] = useState("");

  const [picking, setPicking] = useState(null);
  const [pickUnits, setPickUnits] = useState([]);
  const [pickQty, setPickQty] = useState(1);
  const [pickSelected, setPickSelected] = useState({});
  const [pickLoading, setPickLoading] = useState(false);
  const [pickError, setPickError] = useState("");

  const activeDraft = useMemo(
    () => drafts.find((draft) => draft.id === activeDraftId) || null,
    [drafts, activeDraftId]
  );

  const draftsWithLines = useMemo(
    () => drafts.filter((draft) => (draft.lines || []).length > 0),
    [drafts]
  );

  const activeLineCount = activeDraft?.lines?.length || 0;

  useEffect(() => {
    if (!isOpen) return;
    persist(drafts, activeDraftId);
  }, [isOpen, drafts, activeDraftId]);

  const ensureActiveDraft = (updater) => {
    let createdId = null;
    setDrafts((current) => {
      const list = [...current];
      let index = list.findIndex((row) => row.id === activeDraftId);
      if (index < 0) {
        const draft = newDraft();
        list.push(draft);
        index = list.length - 1;
        createdId = draft.id;
      }
      list[index] =
        typeof updater === "function" ? updater(list[index]) : { ...list[index], ...updater };
      return list;
    });
    if (createdId) setActiveDraftId(createdId);
  };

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
    const snapshot = loadStored();
    setDrafts(snapshot.drafts);
    setActiveDraftId(snapshot.activeDraftId);
    getObras()
      .then((data) => setObras(Array.isArray(data) ? data : []))
      .catch(() => setObras([]));
    load();
    const hasDraftLines = Array.isArray(draftLines) && draftLines.length > 0;
    if (hasDraftLines || pickItem) {
      setTab("armar");
    } else if (initialTab === "armar" && snapshot.drafts.some((d) => d.lines?.length)) {
      setTab("armar");
    } else {
      setTab("lista");
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (!Array.isArray(draftLines) || draftLines.length === 0) return;
    ensureActiveDraft((draft) => ({
      ...draft,
      lines: mergeLines(draft.lines || [], draftLines),
    }));
    setTab("armar");
    onDraftConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, draftLines]);

  useEffect(() => {
    if (!isOpen || !pickItem) return undefined;
    let cancelled = false;
    const startPick = async () => {
      setTab("armar");
      setPicking(pickItem);
      setPickError("");
      setPickLoading(true);
      setPickQty(1);
      setPickSelected({});
      try {
        const res = await getItemUnits(pickItem.itemId, "en_stock");
        const units = Array.isArray(res?.units)
          ? res.units
          : Array.isArray(res)
            ? res
            : Array.isArray(res?.data)
              ? res.data
              : [];
        const available = units.filter((unit) => {
          if (unit.status && unit.status !== "en_stock") return false;
          if (unit.quantity != null && Number(unit.quantity) <= 0) return false;
          return true;
        });
        if (cancelled) return;
        setPickUnits(available);
        const preset = Math.min(1, available.length) || 1;
        setPickQty(preset);
        setPickSelected(selectFirstN(available, preset));
      } catch (err) {
        if (!cancelled) setPickError(err.message || "No se pudieron cargar los códigos");
      } finally {
        if (!cancelled) setPickLoading(false);
      }
      onPickConsumed?.();
    };
    startPick();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, pickItem]);

  const selectFirstN = (units, n) => {
    const selected = {};
    units.slice(0, Math.min(Math.max(1, Number(n) || 1), units.length)).forEach((unit) => {
      selected[unit.id] = true;
    });
    return selected;
  };

  const confirmTrip = useMemo(
    () => trips.find((trip) => trip.id === confirmId) || null,
    [trips, confirmId]
  );

  if (!isOpen) return null;

  const updateActive = (patch) => {
    if (!activeDraftId) {
      const draft = { ...newDraft(), ...patch };
      setDrafts((current) => [...current, draft]);
      setActiveDraftId(draft.id);
      return;
    }
    setDrafts((current) =>
      current.map((draft) => (draft.id === activeDraftId ? { ...draft, ...patch } : draft))
    );
  };

  const removeLine = (index) => {
    if (!activeDraft) return;
    updateActive({
      lines: activeDraft.lines.filter((_, rowIndex) => rowIndex !== index),
    });
  };

  const createNewCart = () => {
    const draft = newDraft();
    setDrafts((current) => [...current, draft]);
    setActiveDraftId(draft.id);
    setTab("armar");
    setError("");
  };

  const removeActiveCart = () => {
    if (!activeDraftId) return;
    setDrafts((current) => {
      const next = current.filter((draft) => draft.id !== activeDraftId);
      const fallback = next.find((d) => d.lines?.length)?.id || next[0]?.id || null;
      setActiveDraftId(fallback);
      if (!fallback) setTab("lista");
      return next;
    });
  };

  const applyCodePick = () => {
    if (!picking) return;
    const selectedUnits = pickUnits.filter((unit) => pickSelected[unit.id]);
    if (!selectedUnits.length) {
      setPickError("Elegí al menos un código");
      return;
    }
    const lines = selectedUnits.map((unit) => ({
      itemId: picking.itemId,
      quantity: 1,
      code: unit.code || "",
      unitId: unit.id,
      label: unit.name || unit.code || picking.label || "",
    }));
    ensureActiveDraft((draft) => ({
      ...draft,
      lines: mergeLines(draft.lines || [], lines),
    }));
    setPicking(null);
    setPickUnits([]);
    setPickSelected({});
    setPickError("");
    setTab("armar");
  };

  const reopenPickForItem = (itemId, label) => {
    setPicking({ itemId, label });
    setPickError("");
    setPickLoading(true);
    setPickQty(1);
    setPickSelected({});
    getItemUnits(itemId, "en_stock")
      .then((res) => {
        const units = Array.isArray(res?.units)
          ? res.units
          : Array.isArray(res)
            ? res
            : Array.isArray(res?.data)
              ? res.data
              : [];
        const available = units.filter((unit) => {
          if (unit.status && unit.status !== "en_stock") return false;
          if (unit.quantity != null && Number(unit.quantity) <= 0) return false;
          const already = (activeDraft?.lines || []).some(
            (line) => line.unitId === unit.id || (line.code && line.code === unit.code)
          );
          return !already;
        });
        setPickUnits(available);
        const preset = Math.min(1, available.length) || 1;
        setPickQty(preset);
        setPickSelected(selectFirstN(available, preset));
      })
      .catch((err) => setPickError(err.message || "No se pudieron cargar los códigos"))
      .finally(() => setPickLoading(false));
  };

  const saveDraft = async () => {
    const draft = activeDraft;
    if (!draft) {
      setError("No hay un carrito activo");
      return;
    }
    if (!String(draft.place || "").trim()) {
      setError("Elegí la obra");
      return;
    }
    if (!draft.lines?.length) {
      setError("Agregá al menos un producto o pieza");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await createPreparado(draft);
      setDrafts((current) => {
        const next = current.filter((row) => row.id !== draft.id);
        setActiveDraftId(next.find((d) => d.lines?.length)?.id || next[0]?.id || null);
        return next;
      });
      setFeedback({ type: "success", message: "Quedó preparado para retirar." });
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

  const togglePickUnit = (unitId) => {
    setPickSelected((current) => {
      const next = { ...current, [unitId]: !current[unitId] };
      const count = Object.values(next).filter(Boolean).length;
      setPickQty(Math.max(1, count || 1));
      return next;
    });
  };

  const draftLabel = (draft, index) => {
    const place = (draft.place || "").trim();
    const count = draft.lines?.length || 0;
    if (place) return `${place} (${count})`;
    return `Carrito ${index + 1} (${count})`;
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
                  {draftsWithLines.length > 0
                    ? ` · ${draftsWithLines.length} carrito${draftsWithLines.length === 1 ? "" : "s"} a medio armar`
                    : ""}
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
                  Listos / en preparación
                  {draftsWithLines.length > 0 ? ` (${draftsWithLines.length})` : ""}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${tab === "armar" ? "btn-primary" : "btn-outline-primary"}`}
                  onClick={() => {
                    if (!activeDraft) createNewCart();
                    else setTab("armar");
                  }}
                >
                  Armar carrito ({activeLineCount})
                </button>
              </div>

              {error && <div className="alert alert-danger py-2">{error}</div>}

              {tab === "armar" ? (
                <>
                  <p className="text-secondary small">
                    La obra se elige ahora. Quién lo busca puede quedar vacío y completarse al retirar.
                    Al preparar, el stock queda reservado hasta retirar o deshacer. Podés tener varios carritos a medio armar.
                  </p>

                  <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
                    {drafts.map((draft, index) => (
                      <button
                        key={draft.id}
                        type="button"
                        className={`btn btn-sm ${draft.id === activeDraftId ? "btn-secondary" : "btn-outline-secondary"}`}
                        onClick={() => setActiveDraftId(draft.id)}
                      >
                        {draftLabel(draft, index)}
                      </button>
                    ))}
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={createNewCart}>
                      Nuevo carrito
                    </button>
                    {activeDraft && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger"
                        disabled={saving}
                        onClick={removeActiveCart}
                      >
                        Quitar carrito
                      </button>
                    )}
                  </div>

                  {picking && (
                    <div className="border rounded p-3 mb-3 bg-light">
                      <div className="fw-semibold mb-1">Elegir códigos — {picking.label}</div>
                      <p className="small text-secondary mb-2">
                        Indicá cuántas piezas y marcá los códigos. Se preseleccionan los primeros disponibles.
                      </p>
                      {pickError && <div className="alert alert-danger py-2">{pickError}</div>}
                      {pickLoading ? (
                        <div className="text-secondary">Cargando códigos…</div>
                      ) : pickUnits.length === 0 ? (
                        <div className="app-muted small">No hay códigos en depósito para este producto.</div>
                      ) : (
                        <>
                          <div className="mb-2" style={{ maxWidth: 140 }}>
                            <label className="form-label small mb-1">Cantidad</label>
                            <NumberInput
                              className="form-control form-control-sm"
                              min="1"
                              max={pickUnits.length}
                              value={pickQty}
                              onChange={(e) => {
                                const value = e.target.value;
                                setPickQty(value);
                                setPickSelected(selectFirstN(pickUnits, value));
                              }}
                            />
                          </div>
                          <div className="vstack gap-1 mb-2" style={{ maxHeight: 220, overflow: "auto" }}>
                            {pickUnits.map((unit) => (
                              <label key={unit.id} className="d-flex align-items-center gap-2 small mb-0">
                                <input
                                  type="checkbox"
                                  checked={Boolean(pickSelected[unit.id])}
                                  onChange={() => togglePickUnit(unit.id)}
                                />
                                <span>
                                  {unit.code}
                                  {unit.name ? ` · ${unit.name}` : ""}
                                </span>
                              </label>
                            ))}
                          </div>
                        </>
                      )}
                      <div className="d-flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={pickLoading || pickUnits.length === 0}
                          onClick={applyCodePick}
                        >
                          Sumar al carrito
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary"
                          onClick={() => {
                            setPicking(null);
                            setPickError("");
                          }}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}

                  {!activeDraft ? (
                    <div className="app-muted small">
                      Tocá <strong>Nuevo carrito</strong> o <strong>Preparar para retirar</strong> desde Productos.
                    </div>
                  ) : (
                    <>
                      <div className="mb-3">
                        <label className="form-label">Obra</label>
                        <ObraPicker
                          obras={obras}
                          value={activeDraft.place}
                          onChange={(place) => updateActive({ place })}
                        />
                      </div>
                      <div className="mb-3">
                        <label className="form-label">Quién lo busca (opcional)</label>
                        <PersonPicker
                          value={activeDraft.pickup_person}
                          onChange={(pickup_person) => updateActive({ pickup_person })}
                          disabled={saving}
                        />
                      </div>
                      <div className="mb-3">
                        <label className="form-label">Nota (opcional)</label>
                        <input
                          className="form-control"
                          value={activeDraft.note}
                          onChange={(e) => updateActive({ note: e.target.value })}
                        />
                      </div>
                      <div className="mb-3">
                        <label className="form-label">Líneas</label>
                        {activeDraft.lines.length === 0 ? (
                          <div className="app-muted small">
                            Todavía no hay nada. Desde Productos o el detalle usá <strong>Preparar para retirar</strong>.
                          </div>
                        ) : (
                          <div className="vstack gap-2">
                            {activeDraft.lines.map((line, index) => (
                              <div key={`${line.itemId}-${line.code}-${index}`} className="border rounded p-2">
                                <div className="d-flex justify-content-between gap-2">
                                  <div>
                                    <div className="fw-semibold">{line.label || line.code || `Ítem ${line.itemId}`}</div>
                                    {line.code && <div className="small text-secondary">{line.code}</div>}
                                  </div>
                                  <div className="d-flex flex-wrap gap-1">
                                    {(line.code || line.unitId) && (
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline-primary"
                                        disabled={saving}
                                        onClick={() => reopenPickForItem(line.itemId, line.label)}
                                      >
                                        Sumar más
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-secondary"
                                      disabled={saving}
                                      onClick={() => removeLine(index)}
                                    >
                                      Quitar
                                    </button>
                                  </div>
                                </div>
                                {!line.code && !line.unitId && (
                                  <div className="mt-2" style={{ maxWidth: 120 }}>
                                    <label className="form-label small mb-1">Cantidad</label>
                                    <NumberInput
                                      className="form-control form-control-sm"
                                      min="1"
                                      value={line.quantity}
                                      onChange={(e) => {
                                        const quantity = e.target.value;
                                        updateActive({
                                          lines: activeDraft.lines.map((row, rowIndex) =>
                                            rowIndex === index ? { ...row, quantity } : row
                                          ),
                                        });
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
                  )}
                </>
              ) : loading ? (
                <div className="text-secondary">Cargando…</div>
              ) : (
                <div className="vstack gap-3">
                  <div>
                    <div className="fw-semibold mb-2">En preparación</div>
                    {draftsWithLines.length === 0 ? (
                      <div className="app-muted small">No hay carritos a medio armar.</div>
                    ) : (
                      <div className="vstack gap-2">
                        {draftsWithLines.map((draft, index) => (
                          <div key={draft.id} className="border rounded p-3">
                            <div className="d-flex flex-wrap justify-content-between gap-2 mb-2">
                              <div>
                                <div className="fw-semibold">
                                  {(draft.place || "").trim() || `Carrito ${index + 1}`}
                                </div>
                                <div className="small text-secondary">
                                  {draft.pickup_person
                                    ? `Lo busca ${draft.pickup_person}`
                                    : "Sin persona todavía"}
                                  {" · "}
                                  {draft.lines.length} línea{draft.lines.length === 1 ? "" : "s"}
                                </div>
                                {draft.note && <div className="small">{draft.note}</div>}
                              </div>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  setActiveDraftId(draft.id);
                                  setTab("armar");
                                }}
                              >
                                Seguir armando
                              </button>
                            </div>
                            <div className="small">
                              {draft.lines.map((line, lineIndex) => (
                                <div key={`${line.itemId}-${line.code}-${lineIndex}`}>
                                  {line.code
                                    ? `${line.code} · ${line.label || ""}`
                                    : `${line.label || `Ítem ${line.itemId}`} × ${line.quantity}`}
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="fw-semibold mb-2">Listos para retirar</div>
                    {trips.length === 0 ? (
                      <div className="app-muted small">No hay preparados listos.</div>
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
                </div>
              )}
            </div>
            <div className="modal-footer">
              {tab === "armar" ? (
                <>
                  <button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={onClose}>
                    Cerrar
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={saving || !activeDraft?.lines?.length}
                    onClick={saveDraft}
                  >
                    {saving ? "Guardando…" : "Preparar para retirar"}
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
