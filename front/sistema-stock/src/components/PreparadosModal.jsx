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

const newDraft = (name = "") => ({
  id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name: name || "",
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
    const drafts = (Array.isArray(parsed?.drafts) ? parsed.drafts : []).map((draft) => ({
      ...draft,
      name: draft.name || "",
      lines: Array.isArray(draft.lines) ? draft.lines : [],
    }));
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
    /* ignore */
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

const parseUnitsPayload = (res) => {
  const units = Array.isArray(res?.units)
    ? res.units
    : Array.isArray(res)
      ? res
      : Array.isArray(res?.data)
        ? res.data
        : [];
  return {
    units,
    innerQuantity: Boolean(res?.inner_quantity),
  };
};

const filterAvailableUnits = (units, { innerQuantity, takenUnitIds, takenCodes }) =>
  units.filter((unit) => {
    if (unit.status && unit.status !== "en_stock") return false;
    if (innerQuantity && Number(unit.quantity || 0) <= 0) return false;
    if (unit.id != null && takenUnitIds.has(unit.id)) return false;
    if (unit.code && takenCodes.has(String(unit.code))) return false;
    return true;
  });

const ConfirmDialog = ({ open, title, message, confirmLabel = "Confirmar", danger = false, busy = false, onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div
      className="modal show d-block fade"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1090 }}
      onClick={() => {
        if (!busy) onCancel?.();
      }}
    >
      <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className={`modal-header ${danger ? "bg-warning" : "bg-light"}`}>
            <h5 className="modal-title mb-0">{title}</h5>
            <button type="button" className="btn-close" disabled={busy} aria-label="Cerrar" onClick={onCancel} />
          </div>
          <div className="modal-body">
            <p className="mb-0" style={{ whiteSpace: "pre-wrap" }}>{message}</p>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={onCancel}>
              Cancelar
            </button>
            <button
              type="button"
              className={`btn ${danger ? "btn-danger" : "btn-primary"}`}
              disabled={busy}
              onClick={onConfirm}
            >
              {busy ? "Esperá…" : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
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
  const [confirm, setConfirm] = useState(null);

  const [picking, setPicking] = useState(null);
  const [pickUnits, setPickUnits] = useState([]);
  const [pickInner, setPickInner] = useState(false);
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

  const visibleDrafts = useMemo(() => {
    const list = drafts.filter((draft) => draft.id === activeDraftId || (draft.lines || []).length > 0);
    return list.length ? list : drafts;
  }, [drafts, activeDraftId]);

  const takenAcrossDrafts = useMemo(() => {
    const takenUnitIds = new Set();
    const takenCodes = new Set();
    drafts.forEach((draft) => {
      (draft.lines || []).forEach((line) => {
        if (line.unitId != null) takenUnitIds.add(line.unitId);
        if (line.code) takenCodes.add(String(line.code));
      });
    });
    return { takenUnitIds, takenCodes };
  }, [drafts]);

  const activeLineCount = activeDraft?.lines?.length || 0;
  const activePiecesCount = useMemo(() => {
    if (!activeDraft?.lines?.length) return 0;
    return activeDraft.lines.reduce((sum, line) => sum + Number(line.quantity || 1), 0);
  }, [activeDraft]);

  const groupedActiveLines = useMemo(() => {
    if (!activeDraft?.lines?.length) return [];
    const groups = [];
    const indexByKey = new Map();
    activeDraft.lines.forEach((line, index) => {
      if (line.code || line.unitId) {
        const key = `u:${line.itemId}`;
        if (!indexByKey.has(key)) {
          indexByKey.set(key, groups.length);
          groups.push({
            type: "codes",
            itemId: line.itemId,
            label: line.label || line.code || `Ítem ${line.itemId}`,
            lines: [],
            indexes: [],
          });
        }
        const group = groups[indexByKey.get(key)];
        group.lines.push(line);
        group.indexes.push(index);
        if (line.label && !group.label.includes(line.label)) group.label = line.label;
      } else {
        groups.push({
          type: "qty",
          itemId: line.itemId,
          label: line.label || `Ítem ${line.itemId}`,
          line,
          index,
        });
      }
    });
    return groups;
  }, [activeDraft]);

  useEffect(() => {
    if (!isOpen) return;
    persist(drafts, activeDraftId);
  }, [isOpen, drafts, activeDraftId]);

  const askConfirm = (opts) =>
    new Promise((resolve) => {
      setConfirm({
        title: opts.title || "Confirmar",
        message: opts.message || "",
        confirmLabel: opts.confirmLabel || "Confirmar",
        danger: Boolean(opts.danger),
        resolve,
      });
    });

  const closeConfirm = (value) => {
    const current = confirm;
    setConfirm(null);
    current?.resolve?.(value);
  };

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

  const selectFirstN = (units, n) => {
    const selected = {};
    units.slice(0, Math.min(Math.max(1, Number(n) || 1), units.length)).forEach((unit) => {
      selected[unit.id] = true;
    });
    return selected;
  };

  const startCodePick = async (item, { excludeTaken = true } = {}) => {
    setTab("armar");
    setPicking(item);
    setPickError("");
    setPickLoading(true);
    setPickQty(1);
    setPickSelected({});
    try {
      const res = await getItemUnits(item.itemId, "en_stock");
      const { units, innerQuantity } = parseUnitsPayload(res);
      setPickInner(innerQuantity);
      const taken = excludeTaken
        ? takenAcrossDrafts
        : { takenUnitIds: new Set(), takenCodes: new Set() };
      const available = filterAvailableUnits(units, {
        innerQuantity,
        takenUnitIds: taken.takenUnitIds,
        takenCodes: taken.takenCodes,
      });
      setPickUnits(available);
      const alreadyInCart = (activeDraft?.lines || []).filter((line) => line.itemId === item.itemId).length;
      const preset = Math.min(Math.max(1, 1), available.length) || 1;
      setPickQty(preset);
      setPickSelected(selectFirstN(available, preset));
      if (!available.length) {
        setPickError(
          alreadyInCart > 0
            ? `Ya hay ${alreadyInCart} en el carrito y no quedan más códigos libres en depósito.`
            : "No hay códigos en depósito para este producto."
        );
      }
    } catch (err) {
      setPickError(err.message || "No se pudieron cargar los códigos");
      setPickUnits([]);
    } finally {
      setPickLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !pickItem) return undefined;
    let cancelled = false;
    (async () => {
      await startCodePick(pickItem);
      if (!cancelled) onPickConsumed?.();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, pickItem]);

  if (!isOpen) return null;

  const draftLabel = (draft, index) => {
    const name = (draft.name || "").trim();
    const place = (draft.place || "").trim();
    const count = draft.lines?.length || 0;
    const pieces = (draft.lines || []).reduce((sum, line) => sum + Number(line.quantity || 1), 0);
    const title = name || place || `Carrito ${index + 1}`;
    return `${title} (${pieces || count})`;
  };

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

  const removeLineIndexes = async (indexes, label) => {
    const ok = await askConfirm({
      title: "Quitar del carrito",
      message: label
        ? `¿Sacar "${label}" de este carrito?`
        : "¿Sacar estas líneas del carrito?",
      confirmLabel: "Quitar",
      danger: true,
    });
    if (!ok || !activeDraft) return;
    const drop = new Set(indexes);
    updateActive({
      lines: activeDraft.lines.filter((_, rowIndex) => !drop.has(rowIndex)),
    });
  };

  const createNewCart = async () => {
    const ok = await askConfirm({
      title: "Nuevo carrito",
      message: "Se crea otro carrito a medio armar (por ejemplo para otra obra). ¿Continuar?",
      confirmLabel: "Crear",
    });
    if (!ok) return;
    const draft = newDraft();
    setDrafts((current) => [...current, draft]);
    setActiveDraftId(draft.id);
    setTab("armar");
    setError("");
  };

  const removeActiveCart = async () => {
    if (!activeDraftId) return;
    const draft = activeDraft;
    const ok = await askConfirm({
      title: "Quitar carrito",
      message: draft?.lines?.length
        ? `Este carrito tiene ${draft.lines.length} línea(s). Se pierde lo armado (todavía no estaba reservado en el servidor). ¿Quitar?`
        : "¿Quitar este carrito vacío?",
      confirmLabel: "Quitar carrito",
      danger: true,
    });
    if (!ok) return;
    setDrafts((current) => {
      const next = current.filter((row) => row.id !== activeDraftId);
      const fallback = next.find((d) => d.lines?.length)?.id || next[0]?.id || null;
      setActiveDraftId(fallback);
      if (!fallback) setTab("lista");
      return next;
    });
    setPicking(null);
  };

  const applyCodePick = async () => {
    if (!picking) return;
    const selectedUnits = pickUnits.filter((unit) => pickSelected[unit.id]);
    if (!selectedUnits.length) {
      setPickError("Elegí al menos un código");
      return;
    }
    const ok = await askConfirm({
      title: "Sumar al carrito",
      message: `Vas a sumar ${selectedUnits.length} pieza(s) de "${picking.label}" a este carrito:\n${selectedUnits
        .slice(0, 12)
        .map((unit) => `• ${unit.code}${unit.name ? ` · ${unit.name}` : ""}`)
        .join("\n")}${selectedUnits.length > 12 ? `\n… y ${selectedUnits.length - 12} más` : ""}`,
      confirmLabel: "Sumar",
    });
    if (!ok) return;
    const lines = selectedUnits.map((unit) => ({
      itemId: picking.itemId,
      quantity: pickInner ? Math.max(1, Number(unit.quantity || 1)) : 1,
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
    const pieces = draft.lines.reduce((sum, line) => sum + Number(line.quantity || 1), 0);
    const ok = await askConfirm({
      title: "Preparar para retirar",
      message:
        `Se va a dejar listo el carrito "${(draft.name || draft.place).trim()}" para la obra ${draft.place}.\n` +
        `${draft.lines.length} línea(s) / ${pieces} unidad(es).\n\n` +
        "El stock queda reservado hasta retirar o deshacer. ¿Continuar?",
      confirmLabel: "Preparar para retirar",
      danger: true,
    });
    if (!ok) return;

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
    const trip = trips.find((row) => row.id === tripId);
    const ok = await askConfirm({
      title: "Deshacer preparado",
      message: trip
        ? `¿Deshacer el preparado de ${trip.place}? El stock vuelve a quedar disponible.`
        : "¿Deshacer este preparado? El stock vuelve a quedar disponible.",
      confirmLabel: "Deshacer",
      danger: true,
    });
    if (!ok) return;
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
    const trip = trips.find((row) => row.id === confirmId);
    const ok = await askConfirm({
      title: "Confirmar retiro",
      message: `Se va a registrar el retiro real de "${trip?.place || "la obra"}" a nombre de ${confirmPerson.trim()}. ¿Continuar?`,
      confirmLabel: "Confirmar retiro",
      danger: true,
    });
    if (!ok) return;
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

  const handleClose = async () => {
    if (saving) return;
    if (draftsWithLines.length > 0) {
      const ok = await askConfirm({
        title: "Cerrar preparados",
        message:
          `Tenés ${draftsWithLines.length} carrito(s) a medio armar. Se guardan en esta sesión del navegador hasta que los prepares o los quites.\n¿Cerrar igual?`,
        confirmLabel: "Cerrar",
      });
      if (!ok) return;
    }
    onClose();
  };

  return (
    <>
      <div
        className="modal show d-block fade"
        tabIndex="-1"
        style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1070 }}
        onClick={handleClose}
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
                    ? ` · ${draftsWithLines.length} a medio armar`
                    : ""}
                </div>
              </div>
              <button type="button" className="btn-close" disabled={saving} onClick={handleClose} aria-label="Cerrar" />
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
                    if (!activeDraft) {
                      const draft = newDraft();
                      setDrafts((current) => (current.length ? current : [draft]));
                      if (!activeDraftId) setActiveDraftId(draft.id);
                    }
                    setTab("armar");
                  }}
                >
                  Armar carrito ({activePiecesCount})
                </button>
              </div>

              {error && <div className="alert alert-danger py-2">{error}</div>}

              {tab === "armar" ? (
                <>
                  <p className="text-secondary small mb-3">
                    Poné un nombre al carrito (ej. <strong>p/ Thedy</strong>), elegí la obra y sumá productos.
                    Con códigos elegís cuántas piezas; el total se ve abajo. Podés armar varios carritos a la vez.
                  </p>

                  <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
                    {visibleDrafts.map((draft, index) => (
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
                        Poné cuántas querés llevar y marcá los códigos. Se preseleccionan los primeros libres.
                        Ya en algún carrito no vuelven a aparecer.
                      </p>
                      {pickError && <div className="alert alert-warning py-2">{pickError}</div>}
                      {pickLoading ? (
                        <div className="text-secondary">Cargando códigos…</div>
                      ) : pickUnits.length === 0 ? (
                        <div className="app-muted small">No quedan códigos libres en depósito para sumar.</div>
                      ) : (
                        <>
                          <div className="mb-2" style={{ maxWidth: 160 }}>
                            <label className="form-label small mb-1">¿Cuántas piezas?</label>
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
                            <div className="form-text">Disponibles: {pickUnits.length}</div>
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
                          <div className="small text-secondary mb-2">
                            Seleccionadas: {Object.values(pickSelected).filter(Boolean).length}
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
                        <label className="form-label">Nombre del carrito</label>
                        <input
                          className="form-control"
                          placeholder="ej. p/ Thedy"
                          value={activeDraft.name || ""}
                          onChange={(e) => updateActive({ name: e.target.value })}
                        />
                      </div>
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
                        <div className="d-flex justify-content-between align-items-center mb-2">
                          <label className="form-label mb-0">Qué lleva este carrito</label>
                          <span className="small text-secondary">
                            Total: <strong>{activePiecesCount}</strong> unidad(es)
                          </span>
                        </div>
                        {activeDraft.lines.length === 0 ? (
                          <div className="app-muted small">
                            Todavía vacío. Desde Productos usá <strong>Preparar para retirar</strong>.
                          </div>
                        ) : (
                          <div className="vstack gap-2">
                            {groupedActiveLines.map((group) => {
                              if (group.type === "qty") {
                                const line = group.line;
                                return (
                                  <div key={`qty-${group.index}`} className="border rounded p-2">
                                    <div className="d-flex justify-content-between gap-2">
                                      <div>
                                        <div className="fw-semibold">{group.label}</div>
                                        <div className="small text-secondary">Por cantidad</div>
                                      </div>
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline-secondary"
                                        disabled={saving}
                                        onClick={() => removeLineIndexes([group.index], group.label)}
                                      >
                                        Quitar
                                      </button>
                                    </div>
                                    <div className="mt-2" style={{ maxWidth: 140 }}>
                                      <label className="form-label small mb-1">Cantidad a preparar</label>
                                      <NumberInput
                                        className="form-control form-control-sm"
                                        min="1"
                                        value={line.quantity}
                                        onChange={(e) => {
                                          const quantity = e.target.value;
                                          updateActive({
                                            lines: activeDraft.lines.map((row, rowIndex) =>
                                              rowIndex === group.index ? { ...row, quantity } : row
                                            ),
                                          });
                                        }}
                                      />
                                    </div>
                                  </div>
                                );
                              }
                              return (
                                <div key={`codes-${group.itemId}-${group.indexes[0]}`} className="border rounded p-2">
                                  <div className="d-flex justify-content-between gap-2 mb-1">
                                    <div>
                                      <div className="fw-semibold">{group.label}</div>
                                      <div className="small text-secondary">
                                        Llevás <strong>{group.lines.length}</strong> pieza
                                        {group.lines.length === 1 ? "" : "s"} (por código)
                                      </div>
                                    </div>
                                    <div className="d-flex flex-wrap gap-1">
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline-primary"
                                        disabled={saving}
                                        onClick={() =>
                                          startCodePick({ itemId: group.itemId, label: group.label })
                                        }
                                      >
                                        Sumar más
                                      </button>
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline-secondary"
                                        disabled={saving}
                                        onClick={() =>
                                          removeLineIndexes(group.indexes, `${group.label} (${group.lines.length})`)
                                        }
                                      >
                                        Quitar todas
                                      </button>
                                    </div>
                                  </div>
                                  <ul className="small mb-0 ps-3">
                                    {group.lines.map((line, i) => (
                                      <li key={`${line.code}-${group.indexes[i]}`}>
                                        {line.code}
                                        {line.label && line.label !== group.label ? ` · ${line.label}` : ""}
                                        {" "}
                                        <button
                                          type="button"
                                          className="btn btn-link btn-sm p-0 align-baseline"
                                          onClick={() => removeLineIndexes([group.indexes[i]], line.code || line.label)}
                                        >
                                          quitar
                                        </button>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              );
                            })}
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
                        {draftsWithLines.map((draft, index) => {
                          const pieces = (draft.lines || []).reduce(
                            (sum, line) => sum + Number(line.quantity || 1),
                            0
                          );
                          return (
                            <div key={draft.id} className="border rounded p-3">
                              <div className="d-flex flex-wrap justify-content-between gap-2 mb-2">
                                <div>
                                  <div className="fw-semibold">
                                    {(draft.name || "").trim() ||
                                      (draft.place || "").trim() ||
                                      `Carrito ${index + 1}`}
                                  </div>
                                  <div className="small text-secondary">
                                    {(draft.place || "").trim()
                                      ? `Obra ${draft.place}`
                                      : "Sin obra todavía"}
                                    {draft.pickup_person ? ` · Lo busca ${draft.pickup_person}` : ""}
                                    {` · ${pieces} unidad(es)`}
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
                          );
                        })}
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
                  <button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={handleClose}>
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
                <button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={handleClose}>
                  Cerrar
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title}
        message={confirm?.message}
        confirmLabel={confirm?.confirmLabel}
        danger={confirm?.danger}
        busy={saving}
        onCancel={() => closeConfirm(false)}
        onConfirm={() => closeConfirm(true)}
      />
      <FeedbackModal
        open={Boolean(feedback)}
        type={feedback?.type}
        message={feedback?.message}
        onClose={() => setFeedback(null)}
      />
    </>
  );
};

export default PreparadosModal;
