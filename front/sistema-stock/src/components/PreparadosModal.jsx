import { useEffect, useMemo, useState } from "react";
import {
  countPreparados,
  createPreparado,
  deshacerPreparado,
  listPreparados,
  retirarPreparado,
  updatePreparado,
} from "../api/preparados";
import { getItems, getUnitByCode } from "../api/items";
import { getObras } from "../api/obras";
import ObraPicker from "./ObraPicker";
import PersonPicker from "./PersonPicker";
import NumberInput from "./NumberInput";
import FeedbackModal from "./FeedbackModal";
import PreparadoItemPicker from "./PreparadoItemPicker";
import {
  describeDraftContents,
  summarizeSameItem,
  draftDisplayName,
  draftPiecesCount,
  loadPreparadosDrafts,
  newDraft,
  draftFromTrip,
  tripTitle,
  savePreparadosDrafts,
} from "../utils/preparadosDrafts";

const lineKey = (line) => `${line.itemId}:${line.code || ""}:${line.unitId || ""}`;

const mergeLines = (currentLines, incoming) => {
  const next = [...currentLines];
  incoming.forEach((line) => {
    if (!line) return;
    const key = lineKey(line);
    const existing = next.find((row) => lineKey(row) === key);
    if (existing) {
      existing.quantity = Number(existing.quantity || 0) + Number(line.quantity || 1);
      if (line.label) existing.label = line.label;
    } else {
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

const ConfirmDialog = ({
  open,
  title,
  message,
  confirmLabel = "Confirmar",
  tone = "primary",
  busy = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;
  const headerClass =
    tone === "danger"
      ? "bg-danger text-white"
      : tone === "success"
        ? "bg-success text-white"
        : "bg-primary text-white";
  const confirmClass =
    tone === "danger" ? "btn-danger" : tone === "success" ? "btn-success" : "btn-primary";
  const closeWhite = tone !== "light";
  return (
    <div
      className="modal show d-block fade"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 2000 }}
      onClick={() => !busy && onCancel?.()}
    >
      <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className={`modal-header ${headerClass}`}>
            <h5 className="modal-title mb-0">{title}</h5>
            <button
              type="button"
              className={`btn-close${closeWhite ? " btn-close-white" : ""}`}
              disabled={busy}
              aria-label="Cerrar"
              onClick={onCancel}
            />
          </div>
          <div className="modal-body">
            <p className="mb-0" style={{ whiteSpace: "pre-wrap" }}>{message}</p>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={onCancel}>
              Cancelar
            </button>
            <button type="button" className={`btn ${confirmClass}`} disabled={busy} onClick={onConfirm}>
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
  focusDraftId = null,
}) => {
  const [tab, setTab] = useState("lista");
  const [obras, setObras] = useState([]);
  const [trips, setTrips] = useState([]);
  const [readyCount, setReadyCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [activeDraftId, setActiveDraftId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [confirmPerson, setConfirmPerson] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [pickingItem, setPickingItem] = useState(null);
  const [hydrated, setHydrated] = useState(false);

  const [searchQ, setSearchQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState([]);
  const [searchError, setSearchError] = useState("");

  const activeDraft = useMemo(
    () => drafts.find((draft) => draft.id === activeDraftId) || null,
    [drafts, activeDraftId]
  );

  const draftsWithLines = useMemo(
    () => drafts.filter((draft) => (draft.lines || []).length > 0),
    [drafts]
  );

  const visibleDrafts = drafts;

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

  const reservedQtyByItem = useMemo(() => {
    const map = new Map();
    drafts.forEach((draft) => {
      (draft.lines || []).forEach((line) => {
        map.set(line.itemId, (map.get(line.itemId) || 0) + Number(line.quantity || 1));
      });
    });
    return map;
  }, [drafts]);

  const reservedByUnitId = useMemo(() => {
    const map = new Map();
    drafts.forEach((draft) => {
      (draft.lines || []).forEach((line) => {
        if (line.unitId == null) return;
        map.set(line.unitId, (map.get(line.unitId) || 0) + Number(line.quantity || 1));
      });
    });
    return map;
  }, [drafts]);

  const activePiecesCount = activeDraft ? draftPiecesCount(activeDraft) : 0;

  useEffect(() => {
    if (!isOpen || !hydrated) return;
    savePreparadosDrafts(drafts, activeDraftId);
  }, [isOpen, hydrated, drafts, activeDraftId]);

  const askConfirm = (opts) =>
    new Promise((resolve) => {
      setConfirm({
        title: opts.title || "Confirmar",
        message: opts.message || "",
        confirmLabel: opts.confirmLabel || "Confirmar",
        tone: opts.tone || (opts.danger ? "danger" : "primary"),
        resolve,
      });
    });

  const closeConfirm = (value) => {
    const current = confirm;
    setConfirm(null);
    current?.resolve?.(value);
  };

  const ensureDraft = (preferredId, updater) => {
    let ensuredId = preferredId || activeDraftId || null;
    setDrafts((current) => {
      const list = [...current];
      const want = preferredId || activeDraftId;
      let index = want ? list.findIndex((row) => row.id === want) : -1;
      if (index < 0 && !want && list.length) {
        index = 0;
        ensuredId = list[0].id;
      }
      if (index < 0) {
        const draft = newDraft();
        if (want) draft.id = want;
        list.push(draft);
        index = list.length - 1;
        ensuredId = draft.id;
      }
      if (typeof updater === "function") {
        list[index] = updater(list[index]);
      }
      return list;
    });
    if (ensuredId) setActiveDraftId(ensuredId);
  };

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [listRes, countRes] = await Promise.all([listPreparados("ready"), countPreparados()]);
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
    if (!isOpen) {
      setHydrated(false);
      return undefined;
    }
    const snapshot = loadPreparadosDrafts();
    setDrafts(snapshot.drafts);
    const focus = focusDraftId || snapshot.activeDraftId;
    setActiveDraftId(focus);
    setHydrated(true);
    getObras()
      .then((data) => setObras(Array.isArray(data) ? data : []))
      .catch(() => setObras([]));
    load();
    if ((Array.isArray(draftLines) && draftLines.length) || pickItem || focusDraftId) {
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
    if (!isOpen || !hydrated) return;
    if (!Array.isArray(draftLines) || !draftLines.length) return;
    ensureDraft(focusDraftId || activeDraftId, (draft) => ({
      ...draft,
      lines: mergeLines(draft.lines || [], draftLines),
    }));
    setTab("armar");
    onDraftConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, hydrated, draftLines]);

  useEffect(() => {
    if (!isOpen || !hydrated || !pickItem) return;
    setTab("armar");
    ensureDraft(pickItem.draftId, (draft) => ({
      ...draft,
      name: draft.name || pickItem.cartName || "",
    }));
    setPickingItem({
      itemId: pickItem.itemId || pickItem.id,
      label: pickItem.label || pickItem.name || "",
      actualAmount: pickItem.actualAmount,
      unitId: pickItem.unitId || null,
      code: pickItem.code || "",
    });
    onPickConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, hydrated, pickItem]);

  useEffect(() => {
    if (!isOpen || tab !== "armar") return undefined;
    const q = searchQ.trim();
    if (q.length < 2) {
      setSearchHits([]);
      setSearchError("");
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setSearchError("");
      try {
        const hits = [];
        try {
          const byCode = await getUnitByCode(q);
          const unit = byCode?.unit || byCode;
          if (unit?.id) {
            hits.push({
              type: "piece",
              itemId: unit.item_id || unit.itemId,
              unitId: unit.id,
              code: unit.code,
              label: unit.name || unit.code,
              subtitle: `Pieza ${unit.code}`,
            });
          }
        } catch {
          /* no unit */
        }
        const itemsRes = await getItems({ name: q }, 1, 15);
        (itemsRes?.data || []).forEach((item) => {
          hits.push({
            type: "item",
            itemId: item.id,
            label: item.name,
            subtitle: `Hay ${item.actualAmount ?? 0} en depósito`,
            actualAmount: item.actualAmount,
            trackUnits: Boolean(item.track_units),
          });
        });
        if (!cancelled) setSearchHits(hits);
      } catch (err) {
        if (!cancelled) {
          setSearchHits([]);
          setSearchError(err.message || "No se pudo buscar");
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, tab, searchQ]);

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

  const removeLineIndexes = async (indexes, label) => {
    const ok = await askConfirm({
      title: "Quitar del carrito",
      message: label ? `¿Sacar "${label}" de este carrito?` : "¿Sacar estas líneas?",
      confirmLabel: "Quitar",
      danger: true,
    });
    if (!ok || !activeDraft) return;
    const drop = new Set(indexes);
    updateActive({ lines: activeDraft.lines.filter((_, i) => !drop.has(i)) });
  };

  const createNewCart = async () => {
    const ok = await askConfirm({
      title: "Nuevo carrito",
      message: "¿Crear otro carrito a medio armar?",
      confirmLabel: "Crear",
    });
    if (!ok) return;
    const draft = newDraft();
    setDrafts((current) => [...current, draft]);
    setActiveDraftId(draft.id);
    setTab("armar");
  };

  const resumeTrip = (trip) => {
    if (!trip?.id) return;
    const existing = drafts.find((draft) => Number(draft.tripId) === Number(trip.id));
    if (existing) {
      setActiveDraftId(existing.id);
      setTab("armar");
      return;
    }
    const draft = draftFromTrip(trip);
    setDrafts((current) => [...current, draft]);
    setActiveDraftId(draft.id);
    setTab("armar");
  };

  const dropActiveDraft = (goToLista = false) => {
    setDrafts((current) => {
      const next = current.filter((row) => row.id !== activeDraftId);
      setActiveDraftId(next.find((d) => d.lines?.length)?.id || next[0]?.id || null);
      if (goToLista || !next.length) setTab("lista");
      return next;
    });
    setPickingItem(null);
  };

  const removeActiveCart = async () => {
    if (!activeDraftId) return;
    const editingReady = Boolean(activeDraft?.tripId);
    const ok = await askConfirm({
      title: "Quitar carrito",
      message: editingReady
        ? "Se descartan los cambios de este carrito. El preparado listo sigue en el servidor hasta que lo retires o lo deshagas. ¿Quitar?"
        : activeDraft?.lines?.length
          ? "Se pierde lo armado de este carrito (aún no reservado en el servidor). ¿Quitar?"
          : "¿Quitar este carrito?",
      confirmLabel: "Quitar carrito",
      tone: "danger",
    });
    if (!ok) return;
    dropActiveDraft(!editingReady);
  };

  const cancelEditReady = async () => {
    if (!activeDraft?.tripId) return;
    const ok = await askConfirm({
      title: "Cancelar cambios",
      message: "Se descartan los cambios. El preparado listo no se borra. ¿Cancelar?",
      confirmLabel: "Cancelar cambios",
      tone: "danger",
    });
    if (!ok) return;
    dropActiveDraft(true);
  };

  const addLinesToActive = (lines) => {
    ensureDraft(activeDraftId, (draft) => ({
      ...draft,
      lines: mergeLines(draft.lines || [], lines),
    }));
    setPickingItem(null);
    setSearchQ("");
    setSearchHits([]);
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
    const pieces = draftPiecesCount(draft);
    const editingReady = Boolean(draft.tripId);
    const ok = await askConfirm({
      title: editingReady ? "Actualizar preparado" : "Preparar para retirar",
      message:
        `Carrito "${draftDisplayName(draft)}", obra ${draft.place}.\n` +
        `Te llevás ${pieces}: ${describeDraftContents(draft)}.\n\n` +
        (editingReady
          ? "Se actualiza el mismo preparado listo. ¿Continuar?"
          : "Queda reservado hasta que lo retiren o lo deshagas. ¿Continuar?"),
      confirmLabel: editingReady ? "Actualizar" : "Preparar para retirar",
      tone: "success",
    });
    if (!ok) return;
    setSaving(true);
    setError("");
    try {
      if (draft.tripId) {
        await updatePreparado(draft.tripId, draft);
      } else {
        await createPreparado(draft);
      }
      setDrafts((current) => {
        const next = current.filter((row) => row.id !== draft.id);
        setActiveDraftId(next.find((d) => d.lines?.length)?.id || next[0]?.id || null);
        return next;
      });
      setFeedback({
        type: "success",
        message: draft.tripId ? "Se actualizó el preparado." : "Quedó preparado para retirar.",
      });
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
        : "¿Deshacer este preparado?",
      confirmLabel: "Deshacer",
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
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

  const applyConfirm = async () => {
    if (!confirmId) return;
    if (!confirmPerson.trim()) {
      setError("Indicá quién lo retira");
      return;
    }
    const trip = trips.find((row) => row.id === confirmId);
    const ok = await askConfirm({
      title: "Confirmar retiro",
      message: `Retiro real de "${trip?.place || "la obra"}" a nombre de ${confirmPerson.trim()}. ¿Continuar?`,
      confirmLabel: "Confirmar retiro",
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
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

  const handleClose = async () => {
    if (saving) return;
    if (drafts.length > 0) {
      const ok = await askConfirm({
        title: "Cerrar preparados",
        message: `Tenés ${drafts.length} carrito(s) a medio armar (se guardan en esta sesión). ¿Cerrar?`,
        confirmLabel: "Cerrar",
      });
      if (!ok) return;
    }
    onClose();
  };

  const openHit = (hit) => {
    if (!hit?.itemId) return;
    if (!activeDraft) {
      const draft = newDraft();
      setDrafts((current) => [...current, draft]);
      setActiveDraftId(draft.id);
    }
    setSearchQ("");
    setSearchHits([]);
    setSearchError("");
    setPickingItem({
      itemId: hit.itemId,
      label: hit.label || "",
      actualAmount: hit.actualAmount,
      unitId: hit.unitId || null,
      code: hit.code || "",
    });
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
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modal-content">
            <div className="modal-header">
              <div>
                <h5 className="modal-title mb-0">Preparados para retirar</h5>
                <div className="small text-secondary">
                  {readyCount} listo{readyCount === 1 ? "" : "s"}
                  {drafts.length > 0 ? ` · ${drafts.length} a medio armar` : ""}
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
                  {readyCount > 0 ? ` (${readyCount})` : ""}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${tab === "armar" ? "btn-primary" : "btn-outline-primary"}`}
                  onClick={() => {
                    if (!drafts.length) {
                      const draft = newDraft();
                      setDrafts([draft]);
                      setActiveDraftId(draft.id);
                    } else if (!activeDraftId) {
                      setActiveDraftId(drafts[0].id);
                    }
                    setTab("armar");
                  }}
                >
                  Armar carrito ({drafts.length})
                </button>
              </div>

              {error && <div className="alert alert-danger py-2">{error}</div>}

              {tab === "armar" ? (
                <>
                  <p className="text-secondary small mb-3">
                    Poné el nombre, la obra y buscá qué sumar. Por cantidad escribís cuántos; si tiene código, tildás las piezas.
                  </p>

                  <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
                    {visibleDrafts.map((draft, index) => (
                      <button
                        key={draft.id}
                        type="button"
                        className={`btn btn-sm ${draft.id === activeDraftId ? "btn-secondary" : "btn-outline-secondary"}`}
                        onClick={() => setActiveDraftId(draft.id)}
                      >
                        {draftDisplayName(draft, index)} · {draftPiecesCount(draft)}
                      </button>
                    ))}
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={createNewCart}>
                      Nuevo carrito
                    </button>
                    {activeDraft && (
                      <button type="button" className="btn btn-sm btn-outline-danger" disabled={saving} onClick={removeActiveCart}>
                        Quitar carrito
                      </button>
                    )}
                  </div>
                  {activeDraft && (
                    <div className="small text-secondary mb-3">
                      Ya lleva: {describeDraftContents(activeDraft)}
                    </div>
                  )}

                  <div className="mb-3">
                    <label className="form-label">Buscar para sumar al carrito</label>
                    <input
                      className="form-control"
                      placeholder="Nombre de producto, código de pieza…"
                      value={searchQ}
                      onChange={(e) => setSearchQ(e.target.value)}
                    />
                    {searching && <div className="form-text">Buscando…</div>}
                    {searchError && <div className="text-danger small mt-1">{searchError}</div>}
                    {searchHits.length > 0 && (
                      <div className="list-group mt-2" style={{ maxHeight: 220, overflow: "auto" }}>
                        {searchHits.map((hit, index) => (
                          <button
                            key={`${hit.type}-${hit.itemId}-${hit.code || index}`}
                            type="button"
                            className="list-group-item list-group-item-action py-2"
                            onClick={() => openHit(hit)}
                          >
                            <div className="fw-semibold">{hit.label}</div>
                            <div className="small text-secondary">{hit.subtitle}</div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {pickingItem && (
                    <PreparadoItemPicker
                      itemId={pickingItem.itemId}
                      itemLabel={pickingItem.label}
                      depotAmount={pickingItem.actualAmount}
                      alreadyReserved={reservedQtyByItem.get(pickingItem.itemId) || 0}
                      takenUnitIds={takenAcrossDrafts.takenUnitIds}
                      takenCodes={takenAcrossDrafts.takenCodes}
                      reservedByUnitId={reservedByUnitId}
                      preselectUnitId={pickingItem.unitId}
                      preselectCode={pickingItem.code}
                      askConfirm={askConfirm}
                      onCancel={() => setPickingItem(null)}
                      onConfirm={(lines) => addLinesToActive(lines)}
                    />
                  )}

                  {!activeDraft ? (
                    <div className="app-muted small">Creá un carrito o buscá un producto para empezar.</div>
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
                            Todavía vacío. Usá el buscador de arriba o <strong>Preparar</strong> desde Productos.
                          </div>
                        ) : (
                          <div className="vstack gap-2">
                            {(() => {
                              const buckets = new Map();
                              activeDraft.lines.forEach((line, index) => {
                                const key = line.itemId ?? line.label;
                                if (!buckets.has(key)) buckets.set(key, { lines: [], indexes: [] });
                                buckets.get(key).lines.push(line);
                                buckets.get(key).indexes.push(index);
                              });
                              return [...buckets.values()].map((bucket) => {
                                const summary = summarizeSameItem(bucket.lines);
                                const qtyIndex = bucket.indexes.find((index) => !activeDraft.lines[index].code && !activeDraft.lines[index].unitId);
                                const codedCount = bucket.lines.filter((line) => line.code || line.unitId).length;
                                return (
                                  <div key={bucket.indexes[0]} className="border rounded p-2">
                                    <div className="d-flex justify-content-between gap-2">
                                      <div>
                                        <div className="fw-semibold">{summary.total} × {summary.name}</div>
                                        {summary.codes.length > 0 && (
                                          <div className="small text-secondary">
                                            {summary.codes.join(", ")}
                                          </div>
                                        )}
                                      </div>
                                      <div className="d-flex gap-1">
                                        <button
                                          type="button"
                                          className="btn btn-sm btn-outline-primary"
                                          onClick={() =>
                                            setPickingItem({
                                              itemId: bucket.lines[0].itemId,
                                              label: summary.name,
                                            })
                                          }
                                        >
                                          Sumar más
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-sm btn-outline-secondary"
                                          onClick={() => removeLineIndexes(bucket.indexes, `${summary.total} × ${summary.name}`)}
                                        >
                                          Quitar
                                        </button>
                                      </div>
                                    </div>
                                    {qtyIndex != null && (
                                      <div className="mt-2" style={{ maxWidth: 140 }}>
                                        <label className="form-label small mb-1">Cantidad</label>
                                        <NumberInput
                                          className="form-control form-control-sm"
                                          min={Math.max(1, codedCount)}
                                          value={summary.total}
                                          onChange={(e) => {
                                            const nextTotal = Math.max(codedCount, Number(e.target.value) || codedCount);
                                            const nextQty = Math.max(0, nextTotal - codedCount);
                                            updateActive({
                                              lines: activeDraft.lines
                                                .map((row, i) => (i === qtyIndex ? { ...row, quantity: nextQty, label: summary.name } : row))
                                                .filter((row) => row.code || row.unitId || Number(row.quantity) > 0),
                                            });
                                          }}
                                        />
                                      </div>
                                    )}
                                  </div>
                                );
                              });
                            })()}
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
                                <div className="fw-semibold">{tripTitle(draft)}</div>
                                <div className="small text-secondary">
                                  {`${draftPiecesCount(draft)} unidad(es)`}
                                </div>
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
                            <div className="small">{describeDraftContents(draft)}</div>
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
                                <div className="fw-semibold">{tripTitle(trip)}</div>
                                <div className="small text-secondary">
                                  Preparó {trip.prepared_by}
                                  {trip.pickup_person ? ` · Lo busca ${trip.pickup_person}` : " · Sin persona"}
                                  {` · ${trip.units_count} ítem(s)`}
                                </div>
                              </div>
                              <div className="d-flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success"
                                  disabled={saving}
                                  onClick={() => {
                                    setConfirmId(trip.id);
                                    setConfirmPerson(trip.pickup_person || "");
                                  }}
                                >
                                  Retirar
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-primary"
                                  disabled={saving}
                                  onClick={() => resumeTrip(trip)}
                                >
                                  Seguir preparando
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
                            <div className="small">{describeDraftContents({ lines: trip.lines || [] })}</div>
                            {confirmId === trip.id && (
                              <div className="border-top pt-2 mt-2">
                                <label className="form-label">Quién lo retira</label>
                                <PersonPicker value={confirmPerson} onChange={setConfirmPerson} disabled={saving} />
                                <div className="d-flex gap-2 mt-2">
                                  <button type="button" className="btn btn-sm btn-success" disabled={saving} onClick={applyConfirm}>
                                    Confirmar retiro
                                  </button>
                                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setConfirmId(null)}>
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
                  {activeDraft?.tripId ? (
                    <button type="button" className="btn btn-outline-danger" disabled={saving} onClick={cancelEditReady}>
                      Cancelar
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-success"
                    disabled={saving || !activeDraft?.lines?.length}
                    onClick={saveDraft}
                  >
                    {saving ? "Guardando…" : activeDraft?.tripId ? "Actualizar preparado" : "Preparar para retirar"}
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
        tone={confirm?.tone || "primary"}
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
