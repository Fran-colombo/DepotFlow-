import { useEffect, useMemo, useState } from "react";
import {
  countPreparados,
  createPreparado,
  deshacerPreparado,
  listPreparados,
  retirarPreparado,
} from "../api/preparados";
import { getItems, getUnitByCode } from "../api/items";
import { getObras } from "../api/obras";
import ObraPicker from "./ObraPicker";
import PersonPicker from "./PersonPicker";
import NumberInput from "./NumberInput";
import FeedbackModal from "./FeedbackModal";
import PreparadoItemPicker from "./PreparadoItemPicker";
import {
  draftDisplayName,
  draftPiecesCount,
  loadPreparadosDrafts,
  newDraft,
  savePreparadosDrafts,
} from "../utils/preparadosDrafts";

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

const ConfirmDialog = ({ open, title, message, confirmLabel = "Confirmar", danger = false, busy = false, onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div
      className="modal show d-block fade"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex: 1090 }}
      onClick={() => !busy && onCancel?.()}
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
            <button type="button" className={`btn ${danger ? "btn-danger" : "btn-primary"}`} disabled={busy} onClick={onConfirm}>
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

  const reservedQtyByItem = useMemo(() => {
    const map = new Map();
    drafts.forEach((draft) => {
      (draft.lines || []).forEach((line) => {
        if (line.code || line.unitId) return;
        map.set(line.itemId, (map.get(line.itemId) || 0) + Number(line.quantity || 0));
      });
    });
    return map;
  }, [drafts]);

  const activePiecesCount = activeDraft ? draftPiecesCount(activeDraft) : 0;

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
    savePreparadosDrafts(drafts, activeDraftId);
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

  const ensureDraft = (preferredId, updater) => {
    let createdId = null;
    setDrafts((current) => {
      const list = [...current];
      let index = list.findIndex((row) => row.id === (preferredId || activeDraftId));
      if (index < 0) {
        const draft = newDraft();
        list.push(draft);
        index = list.length - 1;
        createdId = draft.id;
      }
      if (typeof updater === "function") {
        list[index] = updater(list[index]);
      }
      return list;
    });
    if (createdId) setActiveDraftId(createdId);
    else if (preferredId) setActiveDraftId(preferredId);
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
    if (!isOpen) return undefined;
    const snapshot = loadPreparadosDrafts();
    setDrafts(snapshot.drafts);
    const focus = focusDraftId || snapshot.activeDraftId;
    setActiveDraftId(focus);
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
    if (!isOpen) return;
    if (!Array.isArray(draftLines) || !draftLines.length) return;
    ensureDraft(activeDraftId, (draft) => ({
      ...draft,
      lines: mergeLines(draft.lines || [], draftLines),
    }));
    setTab("armar");
    onDraftConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, draftLines]);

  useEffect(() => {
    if (!isOpen || !pickItem) return;
    setTab("armar");
    if (pickItem.draftId) setActiveDraftId(pickItem.draftId);
    if (pickItem.cartName) {
      ensureDraft(pickItem.draftId || activeDraftId, (draft) => ({
        ...draft,
        name: draft.name || pickItem.cartName,
      }));
    }
    setPickingItem({
      itemId: pickItem.itemId || pickItem.id,
      label: pickItem.label || pickItem.name || "",
    });
    onPickConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, pickItem]);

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
            subtitle: item.track_units
              ? `Subcategoría · ${item.actualAmount ?? 0} en depósito · con códigos`
              : `Subcategoría · ${item.actualAmount ?? 0} en depósito · por cantidad`,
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

  const removeActiveCart = async () => {
    if (!activeDraftId) return;
    const ok = await askConfirm({
      title: "Quitar carrito",
      message: activeDraft?.lines?.length
        ? "Se pierde lo armado de este carrito (aún no reservado en el servidor). ¿Quitar?"
        : "¿Quitar este carrito?",
      confirmLabel: "Quitar carrito",
      danger: true,
    });
    if (!ok) return;
    setDrafts((current) => {
      const next = current.filter((row) => row.id !== activeDraftId);
      setActiveDraftId(next.find((d) => d.lines?.length)?.id || next[0]?.id || null);
      if (!next.length) setTab("lista");
      return next;
    });
    setPickingItem(null);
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
    const coded = draft.lines.filter((l) => l.code || l.unitId).length;
    const qty = draft.lines.filter((l) => !l.code && !l.unitId).reduce((s, l) => s + Number(l.quantity || 0), 0);
    const ok = await askConfirm({
      title: "Preparar para retirar",
      message:
        `Carrito "${draftDisplayName(draft)}" → obra ${draft.place}.\n` +
        `${coded} con código + ${qty} por cantidad = ${pieces} unidad(es).\n\n` +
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
    if (draftsWithLines.length > 0) {
      const ok = await askConfirm({
        title: "Cerrar preparados",
        message: `Tenés ${draftsWithLines.length} carrito(s) a medio armar (se guardan en esta sesión). ¿Cerrar?`,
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
    setPickingItem({ itemId: hit.itemId, label: hit.label || "" });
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
                  {draftsWithLines.length > 0 ? ` · ${draftsWithLines.length} a medio armar` : ""}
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
                      setActiveDraftId((id) => id || draft.id);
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
                    Nombrá el carrito, elegí obra y buscá acá productos o códigos para sumar.
                    Las piezas con código y la cantidad sin código se cargan por separado.
                  </p>

                  <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
                    {visibleDrafts.map((draft, index) => (
                      <button
                        key={draft.id}
                        type="button"
                        className={`btn btn-sm ${draft.id === activeDraftId ? "btn-secondary" : "btn-outline-secondary"}`}
                        onClick={() => setActiveDraftId(draft.id)}
                      >
                        {draftDisplayName(draft, index)} ({draftPiecesCount(draft)})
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
                      takenUnitIds={takenAcrossDrafts.takenUnitIds}
                      takenCodes={takenAcrossDrafts.takenCodes}
                      reservedQtyForItem={reservedQtyByItem.get(pickingItem.itemId) || 0}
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
                            {groupedActiveLines.map((group) => {
                              if (group.type === "qty") {
                                return (
                                  <div key={`qty-${group.index}`} className="border rounded p-2">
                                    <div className="d-flex justify-content-between gap-2">
                                      <div>
                                        <div className="fw-semibold">{group.label}</div>
                                        <div className="small text-secondary">Cantidad sin código (subcategoría)</div>
                                      </div>
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline-secondary"
                                        onClick={() => removeLineIndexes([group.index], group.label)}
                                      >
                                        Quitar
                                      </button>
                                    </div>
                                    <div className="mt-2" style={{ maxWidth: 140 }}>
                                      <label className="form-label small mb-1">Cantidad</label>
                                      <NumberInput
                                        className="form-control form-control-sm"
                                        min="1"
                                        value={group.line.quantity}
                                        onChange={(e) => {
                                          const quantity = e.target.value;
                                          updateActive({
                                            lines: activeDraft.lines.map((row, i) =>
                                              i === group.index ? { ...row, quantity } : row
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
                                        Piezas con código: <strong>{group.lines.length}</strong>
                                      </div>
                                    </div>
                                    <div className="d-flex flex-wrap gap-1">
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline-primary"
                                        onClick={() =>
                                          setPickingItem({ itemId: group.itemId, label: group.label })
                                        }
                                      >
                                        Sumar más
                                      </button>
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline-secondary"
                                        onClick={() =>
                                          removeLineIndexes(
                                            group.indexes,
                                            `${group.label} (${group.lines.length})`
                                          )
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
                                        {line.label ? ` · ${line.label}` : ""}{" "}
                                        <button
                                          type="button"
                                          className="btn btn-link btn-sm p-0 align-baseline"
                                          onClick={() =>
                                            removeLineIndexes([group.indexes[i]], line.code || line.label)
                                          }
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
                        {draftsWithLines.map((draft, index) => (
                          <div key={draft.id} className="border rounded p-3">
                            <div className="d-flex flex-wrap justify-content-between gap-2 mb-2">
                              <div>
                                <div className="fw-semibold">{draftDisplayName(draft, index)}</div>
                                <div className="small text-secondary">
                                  {(draft.place || "").trim() ? `Obra ${draft.place}` : "Sin obra"}
                                  {` · ${draftPiecesCount(draft)} unidad(es)`}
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
                            <div className="small">
                              {draft.lines.map((line, i) => (
                                <div key={`${line.itemId}-${line.code}-${i}`}>
                                  {line.code
                                    ? `${line.code} · ${line.label || ""}`
                                    : `${line.label || `Ítem ${line.itemId}`} × ${line.quantity} (sin código)`}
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
                                  {trip.pickup_person ? ` · Lo busca ${trip.pickup_person}` : " · Sin persona"}
                                  {` · ${trip.units_count} ítem(s)`}
                                </div>
                              </div>
                              <div className="d-flex gap-2">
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
                                  {line.code
                                    ? `${line.code} · ${line.label}`
                                    : `${line.label} × ${line.quantity} (sin código)`}
                                </div>
                              ))}
                            </div>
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
