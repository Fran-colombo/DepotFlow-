import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  addObservation,
  deleteUnitImage,
  deleteUnitPhoto,
  devolverItem,
  discardUnit,
  transformUnit,
  markRepuestoUsed,
  getAllItems,
  getItemById,
  getItemUnits,
  getUnitImageUrl,
  listUnitPhotos,
  unitPhotoUrl,
  addPiece,
  getNextCodes,
  moveUnitSubcategory,
  setUnitDepotZones,
  getUnitObservations,
  updateObservation,
  retirarItem,
  updateItem,
  updateUnitProfile,
  updateItemProfile,
  setUnitLabeled,
  uploadUnitImage,
} from "../api/items";
import { getObras } from "../api/obras";
import { getZones } from "../api/zones";
import FeedbackModal from "./FeedbackModal";
import { useConfirm } from "./ConfirmModal";
import ObraPicker from "./ObraPicker";
import PersonPicker from "./PersonPicker";
import CodePreview from "./CodePreview";
import { cleanPrefix, prefixProblem, useCodePreview } from "./pieceCodes";
import IdentidadHerramienta, { identidadCompleta, identidadFaltaMensaje, identidadPayload, pideFicha } from "./IdentidadHerramienta";
import TrasladoModal from "./TrasladoModal";
import NoVolvioModal from "./NoVolvioModal";
import ActionMenu from "./ActionMenu";
import SwitchShedModal from "./SwitchShedModal";
import UpdateItemModal from "./UpdateItem";
import { todayKey } from "./ViajeModal";
import { getSheds } from "../api/sheds";
import { printLabels } from "./printLabels";
import useAuth from "../hooks/useAuth";
import { isMetro, measureMark, measureNoun } from "../measure";
import NumberInput from "./NumberInput";
import { aplicarIdentidad, sugerirIdentidad } from "../api/tecnica";

const clueFromExtras = (extras, etiqueta) => {
  const key = String(etiqueta || "").toLowerCase();
  const found = (extras || []).find((row) => String(row?.etiqueta || "").toLowerCase() === key);
  return found?.valor || "";
};

const SuggestIdentidadPanel = ({ name, marca, codigo, extras, unitId, onApply }) => {
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [candidatos, setCandidatos] = useState([]);

  const run = async () => {
    setBusy(true);
    setError("");
    setAviso("");
    try {
      const result = await sugerirIdentidad({
        name,
        marca,
        codigo,
        tipo: clueFromExtras(extras, "tipo_aparente"),
        medidas: clueFromExtras(extras, "medidas"),
        pistas: clueFromExtras(extras, "pistas"),
        modelo: clueFromExtras(extras, "modelo"),
      });
      setCandidatos(Array.isArray(result?.candidatos) ? result.candidatos : []);
      setAviso(result?.aviso || "");
    } catch (err) {
      setError(err.message || "No se pudo sugerir identidad");
      setCandidatos([]);
    } finally {
      setBusy(false);
    }
  };

  const accept = async (row) => {
    const ok = await ask({
      title: "Aplicar identidad",
      message: `¿Usar ${row.marca} · ${row.codigo || row.modelo} para esta herramienta?`,
      confirmLabel: "Usar esta",
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      if (unitId) {
        await aplicarIdentidad(unitId, {
          marca: row.marca,
          codigo: row.codigo,
          modelo: row.modelo,
        });
      }
      onApply?.(row);
      setAviso("Identidad aplicada.");
    } catch (err) {
      setError(err.message || "No se pudo aplicar la identidad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border rounded p-2 mt-2">
      {dialog}
      <div className="d-flex justify-content-between align-items-center gap-2">
        <div className="fw-semibold small mb-0">Sugerir identidad</div>
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={run}>
          {busy ? "Buscando…" : "Buscar candidatos"}
        </button>
      </div>
      {error && <div className="text-danger small mt-1">{error}</div>}
      {aviso && <div className="small text-secondary mt-1">{aviso}</div>}
      {candidatos.map((row, index) => (
        <div key={`${row.fuente}-${row.codigo}-${index}`} className="small border rounded p-2 mt-2">
          <div>{row.marca} · {row.codigo || row.modelo}</div>
          {row.modelo && <div className="text-secondary">{row.modelo}</div>}
          {row.detalle && <div className="text-secondary">{row.detalle}</div>}
          <div className="text-secondary">{row.fuente}</div>
          <button
            type="button"
            className="btn btn-sm btn-outline-primary mt-1"
            disabled={busy || !row.marca || !row.codigo}
            onClick={() => accept(row)}
          >
            Usar esta
          </button>
        </div>
      ))}
    </div>
  );
};

const ACTION_LABEL = {
  retiro: "Retiro",
  devolucion: "Devolución",
  carga: "Carga",
  traslado: "Traslado",
  descarte: "Tirado",
  no_volvio: "No volvió",
  uso_galpon: "Usado en el galpón",
  transformacion: "Transformado",
};

const REPAIR_PLACE = "Reparación";

function lastRetiroPlace(unit) {
  const rows = [...(unit.history || [])].reverse();
  const retiro = rows.find((row) => row.action === "retiro" && row.place && row.place !== REPAIR_PLACE);
  return retiro?.place || "";
}

function formatNoteWhen(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function codePrefixOf(code) {
  const text = String(code || "").trim().toUpperCase();
  const current = text.match(/^(.+)-(\d{2})-(\d+)$/);
  if (current) return current[1];
  const legacy = text.match(/^([A-Z](?:[A-Z0-9]|-(?=[A-Z0-9]))*)-(\d+)$/);
  if (legacy) return legacy[1];
  return text;
}

function repairAmountOf(unit) {
  return (Array.isArray(unit.out_places) ? unit.out_places : [])
    .filter((row) => row.place === REPAIR_PLACE && row.quantity > 0)
    .reduce((sum, row) => sum + (row.quantity || 0), 0);
}

const PieceCard = ({
  unit,
  item,
  selectable,
  selected,
  onToggle,
  onReload,
  onRetire,
  onPrepare,
  onDevolver,
  onNoVolvio,
  onTransfer,
  onShowHistory,
  onChangeCategory,
  onMoveShed,
  onDiscard,
  onTransform,
  onEditQuantity,
  zones = [],
  homeZoneId = null,
  returning,
  place = "depot",
  isAdmin = false,
  onFeedback,
}) => {
  const { ask, dialog } = useConfirm();
  const [notes, setNotes] = useState([]);
  const [note, setNote] = useState("");
  const [noteBy, setNoteBy] = useState("");
  const [shownNotes, setShownNotes] = useState(3);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState("");
  const [editBy, setEditBy] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [draftName, setDraftName] = useState(unit.name || "");
  const [draftMarca, setDraftMarca] = useState(unit.marca || "");
  const [draftCodigo, setDraftCodigo] = useState(unit.codigo_fabricante || "");
  const [draftIdentityStatus, setDraftIdentityStatus] = useState(unit.identity_status || (unit.marca && unit.codigo_fabricante ? "identificada" : "identificada"));
  const [draftExtras, setDraftExtras] = useState(Array.isArray(unit.datos_extra) ? unit.datos_extra : []);
  const [draftDescription, setDraftDescription] = useState(unit.description || "");
  const [draftBroken, setDraftBroken] = useState(Boolean(unit.is_broken));
  const [draftDamage, setDraftDamage] = useState(unit.damage_note || "");
  const [draftRepair, setDraftRepair] = useState(unit.repair_note || "");
  const [draftModel, setDraftModel] = useState(unit.modelo || "");
  const [draftNeeds, setDraftNeeds] = useState(() => (
    Array.isArray(unit.needs) && unit.needs.length
      ? unit.needs.map((row) => ({ name: row.name || "", part_number: row.part_number || "" }))
      : [{ name: "", part_number: "" }]
  ));
  const [draftFix, setDraftFix] = useState("");
  const [usingSpare, setUsingSpare] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photos, setPhotos] = useState([]);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [photosBusy, setPhotosBusy] = useState(false);
  const [breaksOpen, setBreaksOpen] = useState(false);
  const [zoneRows, setZoneRows] = useState([]);
  const [zoneError, setZoneError] = useState("");
  const [savingZones, setSavingZones] = useState(false);
  const [labeled, setLabeled] = useState(Boolean(unit.labeled));
  const [savingLabel, setSavingLabel] = useState(false);

  useEffect(() => {
    setLabeled(Boolean(unit.labeled));
  }, [unit.id, unit.labeled]);

  const toggleLabeled = async (event) => {
    const next = event.target.checked;
    setLabeled(next);
    setSavingLabel(true);
    setLocalError("");
    try {
      await setUnitLabeled(unit.id, next);
      onReload?.();
    } catch (err) {
      setLabeled(Boolean(unit.labeled));
      setLocalError(err.message || "No se pudo marcar la etiqueta");
    } finally {
      setSavingLabel(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    getUnitObservations(unit.id)
      .then((rows) => {
        if (!cancelled) setNotes(rows || []);
      })
      .catch(() => {
        if (!cancelled) setNotes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [unit.id]);

  useEffect(() => {
    setShownNotes(3);
    setEditingId(null);
    setNote("");
    setNoteBy("");
  }, [unit.id]);

  useEffect(() => {
    setDraftName(unit.name || "");
    setDraftMarca(unit.marca || "");
    setDraftCodigo(unit.codigo_fabricante || "");
    setDraftExtras(Array.isArray(unit.datos_extra) ? unit.datos_extra : []);
    setDraftDescription(unit.description || "");
    setDraftBroken(Boolean(unit.is_broken));
    setDraftDamage(unit.damage_note || "");
    setDraftRepair(unit.repair_note || "");
    setDraftModel(unit.modelo || "");
    setDraftNeeds(
      Array.isArray(unit.needs) && unit.needs.length
        ? unit.needs.map((row) => ({ name: row.name || "", part_number: row.part_number || "" }))
        : [{ name: "", part_number: "" }],
    );
    setDraftFix("");
  }, [unit.id, unit.name, unit.marca, unit.codigo_fabricante, unit.datos_extra, unit.description, unit.is_broken, unit.damage_note, unit.repair_note, unit.modelo, unit.needs]);

  const countsInside = Boolean(item.inner_quantity);
  const depotHere = countsInside ? Math.max(0, Number(unit.quantity) || 0) : (place === "depot" ? 1 : 0);
  const homeZoneName = zones.find((zone) => String(zone.id) === String(homeZoneId))?.name || "";

  useEffect(() => {
    const saved = Array.isArray(unit.depot_zones) ? unit.depot_zones : [];
    if (saved.length > 0) {
      setZoneRows(saved.map((row) => ({
        zone_id: String(row.zone_id),
        quantity: String(row.quantity),
      })));
    } else if (depotHere > 0) {
      setZoneRows([{ zone_id: homeZoneId ? String(homeZoneId) : "", quantity: String(depotHere) }]);
    } else {
      setZoneRows([]);
    }
    setZoneError("");
  }, [unit.id, unit.quantity, unit.depot_zones, depotHere, homeZoneId, place]);

  const saveZones = async () => {
    const places = zoneRows.map((row) => ({
      zone_id: Number(row.zone_id),
      quantity: depotHere === 1 ? 1 : parseInt(row.quantity, 10),
    }));
    if (places.some((row) => !row.zone_id || Number.isNaN(row.quantity) || row.quantity < 1)) {
      setZoneError("Completá la zona y la cantidad");
      return;
    }
    const total = places.reduce((sum, row) => sum + row.quantity, 0);
    if (total !== depotHere) {
      setZoneError(`Las zonas tienen que sumar ${depotHere}`);
      return;
    }
    const ok = await ask({
      title: "Guardar zonas",
      message: `¿Guardar dónde está ${unit.code} en el galpón?`,
      confirmLabel: "Guardar",
    });
    if (!ok) return;
    setSavingZones(true);
    setZoneError("");
    try {
      await setUnitDepotZones(unit.id, places);
      onReload?.();
      onFeedback?.({ type: "success", message: "Se guardó dónde está en el galpón." });
    } catch (err) {
      setZoneError(err.message || "No se pudieron guardar las zonas");
    } finally {
      setSavingZones(false);
    }
  };

  const saveProfile = async () => {
    if (!draftName.trim()) {
      onFeedback?.({ type: "error", message: "El nombre de la pieza es obligatorio" });
      return;
    }
    const fichaPieza = pideFicha(item);
    const draftIdentity = {
      name: draftName,
      marca: draftMarca,
      codigo: draftCodigo,
      extras: draftExtras,
      identity_status: draftIdentityStatus,
    };
    if (fichaPieza && !identidadCompleta(draftIdentity)) {
      onFeedback?.({
        type: "error",
        message: identidadFaltaMensaje(draftIdentity) || "Completá la identidad de la pieza",
      });
      return;
    }
    const closing = Boolean(unit.is_broken) && !draftBroken;
    if (closing && !draftFix.trim()) {
      setLocalError("Contá qué se le hizo");
      return;
    }
    const ok = await ask({
      title: closing ? "Marcar arreglada" : "Guardar pieza",
      message: closing
        ? `¿Marcar ${unit.code} como arreglada?`
        : `¿Guardar los cambios de ${unit.code}?`,
      confirmLabel: closing ? "Se arregló" : "Guardar",
    });
    if (!ok) return;
    setSavingProfile(true);
    setLocalError("");
    try {
      const saved = await updateUnitProfile(unit.id, {
        name: draftName.trim(),
        description: draftDescription.trim(),
        is_broken: draftBroken,
        damage_note: draftBroken ? draftDamage.trim() : "",
        repair_note: draftBroken ? draftRepair.trim() : "",
        modelo: draftModel.trim(),
        needs: draftBroken
          ? draftNeeds
            .filter((row) => row.name.trim())
            .map((row) => ({ name: row.name.trim(), part_number: row.part_number.trim() }))
          : [],
        ...(closing ? { fix_note: draftFix.trim() } : {}),
        ...(fichaPieza ? identidadPayload({ marca: draftMarca, codigo: draftCodigo, extras: draftExtras, identity_status: draftIdentityStatus }) : {}),
      });
      onReload?.();
      const found = Array.isArray(saved?.spare_hints) ? saved.spare_hints.length : 0;
      onFeedback?.({
        type: "success",
        message: closing
          ? "Se arregló."
          : (found ? `Se guardó la pieza. Hay ${found} repuesto${found === 1 ? "" : "s"} que coincide${found === 1 ? "" : "n"}.` : "Se guardó la pieza."),
      });
    } catch (err) {
      const message = err.message || "No se pudo guardar la pieza";
      setLocalError(message);
      onFeedback?.({ type: "error", message });
    } finally {
      setSavingProfile(false);
    }
  };

  const markSpareUsed = async (spareId) => {
    if (usingSpare) return;
    const ok = await ask({
      title: "Marcar usado",
      message: "¿Marcar este repuesto como usado?",
      confirmLabel: "Marcar usado",
      tone: "danger",
    });
    if (!ok) return;
    setUsingSpare(spareId);
    setLocalError("");
    try {
      await markRepuestoUsed(spareId);
      onReload?.();
      onFeedback?.({ type: "success", message: "El repuesto quedó marcado como usado." });
    } catch (err) {
      const message = err.message || "No se pudo marcar el repuesto";
      setLocalError(message);
      onFeedback?.({ type: "error", message });
    } finally {
      setUsingSpare(null);
    }
  };

  const saveNote = async () => {
    const description = note.trim();
    if (!description) return;
    const ok = await ask({
      title: "Guardar observación",
      message: "¿Guardar esta observación?",
      confirmLabel: "Guardar",
    });
    if (!ok) return;
    setNoteBusy(true);
    setLocalError("");
    try {
      const created = await addObservation(item.id, description, noteBy, unit.id);
      setNotes((prev) => [...prev, created]);
      setNote("");
      setNoteBy("");
    } catch (err) {
      setLocalError(err.message || "No se pudo guardar la observación");
    } finally {
      setNoteBusy(false);
    }
  };

  const saveEdit = async () => {
    const description = editText.trim();
    if (!description || editingId == null) return;
    const ok = await ask({
      title: "Actualizar observación",
      message: "¿Guardar los cambios de esta observación?",
      confirmLabel: "Guardar",
    });
    if (!ok) return;
    setNoteBusy(true);
    setLocalError("");
    try {
      const updated = await updateObservation(editingId, description, editBy);
      setNotes((prev) => prev.map((row) => (row.id === editingId ? updated : row)));
      setEditingId(null);
    } catch (err) {
      setLocalError(err.message || "No se pudo editar la observación");
    } finally {
      setNoteBusy(false);
    }
  };

  const loadPhotos = async () => {
    const data = await listUnitPhotos(unit.id);
    const rows = Array.isArray(data?.photos) ? data.photos : [];
    setPhotos(rows);
    setPhotoIndex((current) => (rows.length === 0 ? 0 : Math.min(current, rows.length - 1)));
    return rows;
  };

  const openPhotos = async () => {
    setPhotoOpen(true);
    setPhotoIndex(0);
    setLocalError("");
    try {
      await loadPhotos();
    } catch (err) {
      setLocalError(err.message || "No se pudieron ver las fotos");
    }
  };

  const addPhotos = async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    if (!files.length) return;
    setPhotosBusy(true);
    setLocalError("");
    try {
      for (const file of files) {
        await uploadUnitImage(unit.id, file);
      }
      await loadPhotos();
      onReload?.();
      setPhotoOpen(true);
    } catch (err) {
      setLocalError(err.message || "No se pudo cargar la foto");
      try {
        await loadPhotos();
      } catch {
        /* the error above is the one to show */
      }
      onReload?.();
    } finally {
      setPhotosBusy(false);
    }
  };

  const removePhoto = async (whichLabel) => {
    const ok = await ask({
      title: "Quitar foto",
      message: `¿Quitar ${whichLabel || `la foto de ${unit.code}`}?`,
      confirmLabel: "Quitar",
      tone: "danger",
    });
    if (!ok) return;
    const current = photos[photoIndex];
    setLocalError("");
    setPhotosBusy(true);
    try {
      if (current?.id) {
        const data = await deleteUnitPhoto(unit.id, current.id);
        const rows = Array.isArray(data?.photos) ? data.photos : [];
        setPhotos(rows);
        setPhotoIndex((index) => (rows.length === 0 ? 0 : Math.min(index, rows.length - 1)));
        if (!rows.length) setPhotoOpen(false);
      } else {
        await deleteUnitImage(unit.id);
        setPhotos([]);
        setPhotoOpen(false);
      }
      onReload?.();
    } catch (err) {
      setLocalError(err.message || "No se pudo borrar la foto");
    } finally {
      setPhotosBusy(false);
    }
  };

  const imageUrl = getUnitImageUrl(unit);
  const photoCount = unit.photo_count ?? (imageUrl ? 1 : 0);
  const inner = Boolean(item.inner_quantity);
  const outPlaces = Array.isArray(unit.out_places) ? unit.out_places.filter((row) => row.quantity > 0) : [];
  const obraPlaces = outPlaces.filter((row) => row.place !== REPAIR_PLACE);
  const repairAmount = repairAmountOf(unit);
  const obraLine = obraPlaces
    .map((row) => (inner ? `${row.place} ${row.quantity}` : row.place))
    .filter(Boolean)
    .join(" · ");
  const statusText = place === "repair"
    ? "Fuera de servicio"
    : inner && place === "obra"
      ? "En obra"
      : inner && place === "depot"
        ? "En depósito"
        : unit.status_label;
  const reservedHere = Math.max(0, Number(unit.reserved || 0));
  const availableHere = inner
    ? Math.max(0, Number(unit.available != null ? unit.available : (unit.quantity || 0) - reservedHere))
    : (unit.status === "en_stock" ? 1 : 0);
  const canRetire = place === "depot" && availableHere > 0 && unit.status !== "preparada";
  const canReturn = place === "repair"
    ? (inner ? repairAmount > 0 : unit.status === "fuera_de_servicio")
    : place === "obra" && (inner ? obraPlaces.length > 0 : unit.status === "retirada");
  const orderedNotes = [...notes].sort((a, b) => {
    const left = new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime();
    if (left) return left;
    return (b.id || 0) - (a.id || 0);
  });
  const visibleNotes = orderedNotes.slice(0, shownNotes);
  const canEditQty = isAdmin && inner && (unit.status === "consumida" || place === "depot" || (unit.quantity || 0) === 0);
  const consumable = Boolean(item.is_consumable);
  const repairablePiece = Boolean(item.is_repairable);
  const canDiscard = Boolean(unit.is_broken) || unit.status === "fuera_de_servicio" || place === "repair" || (consumable && place === "depot");
  const canTransform = !inner && !consumable && !repairablePiece && place === "depot" && unit.status === "en_stock";
  const canMoveShed = Boolean(onMoveShed) && place !== "repair" && (unit.status === "en_stock" || unit.status === "retirada");
  const hasBreaks = Array.isArray(unit.breaks) && unit.breaks.length > 0;

  return (
    <div className="border rounded p-3 mb-2 bg-white">
      {dialog}
      <div className="d-flex gap-3">
        {selectable && (
          <input
            type="checkbox"
            className="form-check-input mt-1"
            checked={selected}
            onChange={() => onToggle(unit.id)}
            aria-label={`Seleccionar ${unit.code}`}
          />
        )}
        <div className="position-relative" style={{ width: 72, flexShrink: 0 }}>
          {imageUrl ? (
            <button
              type="button"
              className="btn p-0 border-0"
              title="Ver fotos"
              onClick={openPhotos}
            >
              <img
                src={imageUrl}
                alt={unit.code}
                className="rounded border"
                style={{ width: 72, height: 72, objectFit: "cover", cursor: "zoom-in" }}
              />
            </button>
          ) : (
            <div
              className="rounded border d-flex align-items-center justify-content-center text-secondary"
              style={{ width: 72, height: 72, background: "#f6f7f9" }}
            >
              <i className="bi bi-camera"></i>
            </div>
          )}
          {photoCount > 1 && (
            <span className="badge bg-dark position-absolute bottom-0 end-0">{photoCount}</span>
          )}
        </div>
        <div className="flex-grow-1">
          <div className="d-flex justify-content-between align-items-start gap-2">
            <div>
              <div className="fs-5 fw-bold">{unit.code}</div>
              {unit.name && <div className="fw-semibold">{unit.name}</div>}
              {unit.description && <div className="small">{unit.description}</div>}
              <div className="app-muted small">
                {statusText}
                {place === "depot" ? ` · ${inner ? availableHere : (unit.quantity ?? 1)}${isMetro(item.unit) ? " m" : " en el código"}` : ""}
                {place === "depot" && reservedHere > 0 ? ` · ${reservedHere} preparados` : ""}
                {place === "obra" && obraLine ? ` · ${obraLine}` : ""}
                {place === "repair" && inner && repairAmount > 0 ? ` · ${repairAmount}` : ""}
                {unit.is_broken ? " · Rota" : ""}
                {labeled ? "" : " · Sin etiqueta"}
                {Array.isArray(unit.depot_zones) && unit.depot_zones.length > 0
                  ? ` · ${unit.depot_zones.map((row) => `${row.zone_name} ${row.quantity}`).join(" · ")}`
                  : ""}
              </div>
            </div>
            <div className="d-flex flex-wrap gap-1 justify-content-end">
              <ActionMenu
                label="Movimientos"
                variant="outline-primary"
                disabled={returning}
                items={[
                  canRetire && { label: "Retirar", onClick: () => onRetire(unit) },
                  canRetire && onPrepare && {
                    label: "Preparar para retirar",
                    onClick: () => onPrepare(unit),
                  },
                  canReturn && {
                    label: place === "repair" ? "Volver al depósito" : "Devolver al depósito",
                    onClick: () => onDevolver(unit),
                  },
                  onNoVolvio && canReturn && { label: "No volvió", onClick: () => onNoVolvio(unit) },
                  onTransfer && { label: "Trasladar a otra obra", onClick: () => onTransfer(unit) },
                  canEditQty && { label: "Actualizar cantidad", onClick: () => onEditQuantity(unit) },
                  canTransform && {
                    label: "Transformar",
                    onClick: () => onTransform?.(unit),
                  },
                  canDiscard && {
                    label: "Tirar",
                    danger: true,
                    onClick: () => (consumable && place === "depot" ? onRetire(unit, { discard: true }) : onDiscard?.(unit)),
                  },
                  { divider: true },
                  { label: "Historial", onClick: () => onShowHistory(unit) },
                  hasBreaks && { label: "Ver roturas", onClick: () => setBreaksOpen(true) },
                ]}
              />
              <ActionMenu
                label="Foto"
                items={[
                  { label: "Agregar foto", file: addPhotos, multiple: true },
                  photoCount > 0 && { label: photoCount > 1 ? "Ver fotos" : "Ver foto", onClick: openPhotos },
                  photoCount === 1 && {
                    label: "Quitar foto",
                    danger: true,
                    onClick: () => removePhoto(`la foto de ${unit.code}`),
                  },
                ]}
              />
              <ActionMenu
                label="Cambiar de lugar"
                disabled={returning}
                items={[
                  canMoveShed && { label: "Cambiar de depósito", onClick: () => onMoveShed(unit) },
                  { label: "Cambiar de categoría", onClick: () => onChangeCategory?.(unit) },
                ]}
              />
              {pideFicha(item) && (
                <Link to={`/piezas/${unit.id}/tecnica`} className="btn btn-sm btn-outline-primary">
                  Ver ficha técnica
                </Link>
              )}
            </div>
          </div>
          <label className="form-check mt-2 mb-0">
            <input
              type="checkbox"
              className="form-check-input"
              checked={labeled}
              disabled={savingLabel}
              onChange={toggleLabeled}
            />
            <span className="form-check-label">Etiquetada</span>
          </label>
          <div className="form-text">La etiqueta ya está pegada en la máquina o la herramienta.</div>
          {depotHere > 0 && zones.length > 0 && (
            <div className="mt-3">
              <div className="form-label mb-1">En el galpón</div>
              {zoneRows.map((row, index) => (
                <div className="row g-2 mb-2" key={index}>
                  <div className={depotHere > 1 ? "col-7" : "col-12"}>
                    <select
                      className="form-select"
                      value={row.zone_id}
                      onChange={(e) => setZoneRows((prev) => prev.map((entry, entryIndex) => (
                        entryIndex === index ? { ...entry, zone_id: e.target.value } : entry
                      )))}
                    >
                      <option value="">Elegir zona</option>
                      {zones.map((zone) => (
                        <option key={zone.id} value={zone.id}>{zone.name}</option>
                      ))}
                    </select>
                  </div>
                  {depotHere > 1 && (
                    <div className="col-3">
                      <NumberInput
                        min="1"
                        className="form-control"
                        value={row.quantity}
                        aria-label="Cantidad en la zona"
                        onChange={(e) => setZoneRows((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, quantity: e.target.value } : entry
                        )))}
                      />
                    </div>
                  )}
                  {depotHere > 1 && zoneRows.length > 1 && (
                    <div className="col-2">
                      <button
                        type="button"
                        className="btn btn-outline-secondary w-100"
                        onClick={() => setZoneRows((prev) => prev.filter((_, entryIndex) => entryIndex !== index))}
                      >
                        Quitar
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {depotHere > 1 && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary me-2"
                  onClick={() => setZoneRows((prev) => [...prev, { zone_id: "", quantity: "" }])}
                >
                  Agregar zona
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-outline-primary"
                disabled={savingZones}
                onClick={saveZones}
              >
                Guardar zonas
              </button>
              <div className="form-text">
                {homeZoneName
                  ? `La subcategoría está en ${homeZoneName}. Si una parte está en otra zona, indicála acá.`
                  : "Si una parte está en otra zona del depósito, indicála acá."}
              </div>
              {zoneError && <div className="text-danger small mt-1">{zoneError}</div>}
            </div>
          )}
          {unit.is_broken && (
            <div className="alert alert-warning py-2 small mt-2 mb-0">
              <div className="fw-semibold">Rota</div>
              {unit.modelo && <div>Modelo: {unit.modelo}</div>}
              {unit.damage_note && <div>Qué le pasó: {unit.damage_note}</div>}
              {unit.repair_note && <div>Qué habría que hacer: {unit.repair_note}</div>}
              {Array.isArray(unit.needs) && unit.needs.length > 0 && (
                <div>
                  Haría falta: {unit.needs.map((row) => (
                    row.part_number ? `${row.name} (${row.part_number})` : row.name
                  )).join(", ")}
                </div>
              )}
              {Array.isArray(unit.spare_hints) && unit.spare_hints.length > 0 && (
                <div className="mt-2">
                  <div className="fw-semibold">Hay repuestos que coinciden</div>
                  {unit.spare_hints.map((spare) => (
                    <div key={spare.id} className="mt-1">
                      <div>
                        {spare.name}
                        {spare.part_number ? ` · ${spare.part_number}` : ""}
                        {spare.quantity > 1 ? ` · ${spare.quantity}` : ""}
                      </div>
                      <div>
                        Salió de {spare.source_code || "una máquina"}
                        {spare.source_model ? ` (${spare.source_model})` : ""}
                        {spare.reason ? `. Se tiró porque ${spare.reason}` : ""}
                      </div>
                      {Array.isArray(spare.modelos) && spare.modelos.length > 0 && (
                        <div>
                          {spare.marca
                            ? `Entra en ${spare.marca}: ${spare.modelos.join(", ")}`
                            : `Entra en: ${spare.modelos.join(", ")}`}
                        </div>
                      )}
                      {spare.place && <div>Está en: {spare.place}</div>}
                      {spare.observation && <div>{spare.observation}</div>}
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-dark mt-1"
                        disabled={usingSpare === spare.id}
                        onClick={() => markSpareUsed(spare.id)}
                      >
                        {usingSpare === spare.id ? "Marcando…" : "Marcar usado"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {orderedNotes.length > 0 && (
            <div className="small mt-2">
              <ul className="list-unstyled mb-1">
                {visibleNotes.map((entry) => (
                  <li key={entry.id} className="mb-2">
                    {editingId === entry.id ? (
                      <div className="d-flex flex-column gap-1">
                        <input
                          className="form-control form-control-sm"
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                        />
                        <input
                          className="form-control form-control-sm"
                          value={editBy}
                          placeholder="Si lo dejás vacío, fuiste vos"
                          onChange={(e) => setEditBy(e.target.value)}
                        />
                        <div className="d-flex gap-2">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={noteBusy || !editText.trim()}
                            onClick={saveEdit}
                          >
                            Guardar
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            disabled={noteBusy}
                            onClick={() => setEditingId(null)}
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div>{entry.description}</div>
                        <div className="text-secondary">
                          {formatNoteWhen(entry.date)}
                          {(formatNoteWhen(entry.date) ? " · " : "")}
                          {entry.observed_by || entry.user_name}
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn btn-link btn-sm p-0"
                            onClick={() => {
                              setEditingId(entry.id);
                              setEditText(entry.description || "");
                              setEditBy(entry.observed_by || "");
                            }}
                          >
                            Editar
                          </button>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {orderedNotes.length > shownNotes && (
                <button
                  type="button"
                  className="btn btn-link btn-sm p-0"
                  onClick={() => setShownNotes((count) => count + 5)}
                >
                  Ver más
                </button>
              )}
            </div>
          )}
          <div className="border rounded p-2 mt-2">
            {pideFicha(item) ? (
              <div className="mb-2">
                <IdentidadHerramienta
                  name={draftName}
                  marca={draftMarca}
                  codigo={draftCodigo}
                  extras={draftExtras}
                  identity_status={draftIdentityStatus}
                  onChange={(patch) => {
                    if ("name" in patch) setDraftName(patch.name);
                    if ("marca" in patch) setDraftMarca(patch.marca);
                    if ("codigo" in patch) setDraftCodigo(patch.codigo);
                    if ("extras" in patch) setDraftExtras(patch.extras);
                    if ("identity_status" in patch) setDraftIdentityStatus(patch.identity_status);
                  }}
                />
                <SuggestIdentidadPanel
                  name={draftName}
                  marca={draftMarca}
                  codigo={draftCodigo}
                  extras={draftExtras}
                  unitId={unit.id}
                  onApply={(row) => {
                    setDraftMarca(row.marca || "");
                    setDraftCodigo(row.codigo || "");
                    setDraftIdentityStatus("identificada");
                    if (row.modelo) {
                      setDraftExtras((current) => {
                        const without = (current || []).filter((item) => String(item.etiqueta || "").toLowerCase() !== "modelo");
                        return [...without, { etiqueta: "modelo", valor: row.modelo }];
                      });
                    }
                  }}
                />
              </div>
            ) : (
              <input
                className="form-control form-control-sm mb-2"
                value={draftName}
                placeholder="Nombre de la pieza"
                onChange={(e) => setDraftName(e.target.value)}
              />
            )}
            <textarea
              className="form-control form-control-sm mb-2"
              rows="2"
              value={draftDescription}
              placeholder="Descripción. Qué es, para reconocerlo."
              onChange={(e) => setDraftDescription(e.target.value)}
            />
            <div className="form-check mb-2">
              <input
                id={`broken-${place}-${unit.id}`}
                type="checkbox"
                className="form-check-input"
                checked={draftBroken}
                onChange={(e) => setDraftBroken(e.target.checked)}
              />
              <label className="form-check-label" htmlFor={`broken-${place}-${unit.id}`}>Rota</label>
            </div>
            {draftBroken && (
              <>
                <textarea
                  className="form-control form-control-sm mb-2"
                  rows="2"
                  placeholder="Qué le pasó"
                  value={draftDamage}
                  onChange={(e) => setDraftDamage(e.target.value)}
                />
                <textarea
                  className="form-control form-control-sm mb-2"
                  rows="2"
                  placeholder="Qué habría que hacer"
                  value={draftRepair}
                  onChange={(e) => setDraftRepair(e.target.value)}
                />
                <input
                  className="form-control form-control-sm mb-2"
                  placeholder="Modelo de esta máquina, por ejemplo Skil 6070"
                  value={draftModel}
                  onChange={(e) => setDraftModel(e.target.value)}
                />
                <div className="small text-secondary mb-1">Qué haría falta</div>
                {draftNeeds.map((row, index) => (
                  <div className="row g-1 mb-1" key={`need-${unit.id}-${index}`}>
                    <div className="col-6">
                      <input
                        className="form-control form-control-sm"
                        placeholder="Repuesto, por ejemplo rotor"
                        value={row.name}
                        onChange={(e) => setDraftNeeds((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, name: e.target.value } : entry
                        )))}
                      />
                    </div>
                    <div className="col-4">
                      <input
                        className="form-control form-control-sm"
                        placeholder="Código de pieza"
                        value={row.part_number}
                        onChange={(e) => setDraftNeeds((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, part_number: e.target.value } : entry
                        )))}
                      />
                    </div>
                    <div className="col-2">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary w-100"
                        onClick={() => setDraftNeeds((prev) => (
                          prev.length === 1 ? [{ name: "", part_number: "" }] : prev.filter((_, entryIndex) => entryIndex !== index)
                        ))}
                      >
                        Quitar
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary mb-2"
                  onClick={() => setDraftNeeds((prev) => [...prev, { name: "", part_number: "" }])}
                >
                  Agregar repuesto
                </button>
                <div className="form-text mb-2">
                  Avisa solo si el código de pieza es el mismo, o si este modelo está anotado en un repuesto con el mismo nombre. Sin modelo, solo mira el código.
                </div>
              </>
            )}
            {unit.is_broken && !draftBroken && (
              <textarea
                className="form-control form-control-sm mb-2"
                rows="2"
                placeholder="Qué se le hizo"
                value={draftFix}
                onChange={(e) => setDraftFix(e.target.value)}
              />
            )}
            <button
              type="button"
              className="btn btn-sm btn-outline-primary"
              disabled={savingProfile}
              onClick={saveProfile}
            >
              {unit.is_broken && !draftBroken ? "Se arregló" : "Guardar pieza"}
            </button>
          </div>
          <div className="d-flex flex-column gap-2 mt-2">
            <input
              className="form-control form-control-sm"
              placeholder="Observación de esta pieza"
              autoComplete="off"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  saveNote();
                }
              }}
            />
            <div className="d-flex gap-2">
              <input
                className="form-control form-control-sm"
                placeholder="Quién la anotó. Vacío: fuiste vos"
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                value={noteBy}
                onChange={(e) => setNoteBy(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-outline-primary"
                disabled={noteBusy || !note.trim()}
                onClick={saveNote}
              >
                Anotar
              </button>
            </div>
          </div>
          {localError && <div className="text-danger small mt-1">{localError}</div>}
        </div>
      </div>
      {breaksOpen && Array.isArray(unit.breaks) && (
        <div
          className="modal show d-block"
          style={{ position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1080 }}
          onClick={() => setBreaksOpen(false)}
        >
          <div
            className="modal-dialog modal-dialog-centered modal-dialog-scrollable"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title mb-0">
                  Roturas: {unit.code}
                  {unit.name ? ` ${unit.name}` : ""}
                </h5>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="Cerrar"
                  onClick={() => setBreaksOpen(false)}
                ></button>
              </div>
              <div className="modal-body">
                <ul className="list-unstyled mb-0">
                  {unit.breaks.map((row) => (
                    <li key={row.id} className="mb-3">
                      <div className="fw-semibold">
                        {row.fixed_at ? "Arreglada" : "Abierta"}
                        {row.broken_at
                          ? ` · ${new Date(row.broken_at).toLocaleDateString("es-AR", {
                              year: "numeric",
                              month: "short",
                              day: "numeric",
                            })}`
                          : ""}
                      </div>
                      {row.damage_note && <div>Qué le pasó: {row.damage_note}</div>}
                      {row.repair_note && <div>Qué habría que hacer: {row.repair_note}</div>}
                      {row.fix_note && <div>Qué se le hizo: {row.fix_note}</div>}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-primary" onClick={() => setBreaksOpen(false)}>
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {photoOpen && (
        <div
          className="modal show d-block"
          style={{ position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.72)", zIndex: 1080 }}
          onClick={() => setPhotoOpen(false)}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title mb-0">
                  Fotos de {unit.code}
                  {photos.length > 1 ? ` · ${photoIndex + 1} de ${photos.length}` : ""}
                </h5>
                <button type="button" className="btn-close" aria-label="Cerrar" onClick={() => setPhotoOpen(false)} />
              </div>
              <div className="modal-body">
                {photos.length > 0 ? (
                  <img
                    src={unitPhotoUrl(unit.id, photos[photoIndex] || photos[0])}
                    alt={unit.code}
                    className="img-fluid rounded bg-light w-100"
                    style={{ maxHeight: "60vh", objectFit: "contain" }}
                  />
                ) : (
                  imageUrl && (
                    <img
                      src={imageUrl}
                      alt={unit.code}
                      className="img-fluid rounded bg-light w-100"
                      style={{ maxHeight: "60vh", objectFit: "contain" }}
                    />
                  )
                )}
                {photos.length > 1 && (
                  <div className="d-flex gap-2 overflow-auto mt-3 pb-1">
                    {photos.map((photo, index) => (
                      <button
                        key={photo.id}
                        type="button"
                        className="btn p-0 border-0"
                        onClick={() => setPhotoIndex(index)}
                      >
                        <img
                          src={unitPhotoUrl(unit.id, photo)}
                          alt=""
                          className="rounded border"
                          style={{
                            width: 64,
                            height: 64,
                            objectFit: "cover",
                            outline: index === photoIndex ? "2px solid #228BE6" : "none",
                          }}
                        />
                      </button>
                    ))}
                  </div>
                )}
                <div className="form-text mt-2">
                  La primera es la que se ve en la lista. Podés cargar varias, de distintos lados.
                </div>
                {localError && <div className="text-danger small mt-2">{localError}</div>}
              </div>
              <div className="modal-footer flex-wrap gap-2">
                {photos.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    disabled={photoIndex === 0}
                    onClick={() => setPhotoIndex((index) => Math.max(0, index - 1))}
                  >
                    Anterior
                  </button>
                )}
                {photos.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    disabled={photoIndex >= photos.length - 1}
                    onClick={() => setPhotoIndex((index) => Math.min(photos.length - 1, index + 1))}
                  >
                    Siguiente
                  </button>
                )}
                <label className={`btn btn-primary mb-0${photosBusy ? " disabled" : ""}`}>
                  {photosBusy ? "Guardando…" : "Agregar foto"}
                  <input type="file" accept="image/*" multiple hidden disabled={photosBusy} onChange={addPhotos} />
                </label>
                {(photos.length > 0 || imageUrl) && (
                  <button
                    type="button"
                    className="btn btn-outline-danger"
                    disabled={photosBusy}
                    onClick={() => {
                      const which = photos.length > 1 ? "esta foto" : `la foto de ${unit.code}`;
                      removePhoto(which);
                    }}
                  >
                    Quitar esta
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const ItemDetailModal = ({ item, isOpen, onClose, onChanged, focusCode = "", onAddToPreparado }) => {
  const { role } = useAuth();
  const isAdmin = role === "admin" || role === "sysadmin";
  const [units, setUnits] = useState([]);
  const [codeFilter, setCodeFilter] = useState(focusCode || "");
  const [trackUnits, setTrackUnits] = useState(false);
  const [consumable, setConsumable] = useState(false);
  const [repairable, setRepairable] = useState(false);
  const [missingAmount, setMissingAmount] = useState(0);
  const [depotZones, setDepotZones] = useState([]);
  const [showUnplaced, setShowUnplaced] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [historyUnit, setHistoryUnit] = useState(null);
  const [actionUnit, setActionUnit] = useState(null);
  const [popupPlace, setPopupPlace] = useState("");
  const [popupPerson, setPopupPerson] = useState("");
  const [popupNote, setPopupNote] = useState("");
  const [popupOccurredAt, setPopupOccurredAt] = useState(() => todayKey());
  const [popupError, setPopupError] = useState("");
  const [popupAmount, setPopupAmount] = useState(1);
  const [retireScope, setRetireScope] = useState("parcial");
  const [retireRepair, setRetireRepair] = useState(false);
  const [retireInShed, setRetireInShed] = useState(false);
  const [retireDiscard, setRetireDiscard] = useState(false);
  const [returnFromRepair, setReturnFromRepair] = useState(false);
  const [repairFixed, setRepairFixed] = useState("");
  const [repairFix, setRepairFix] = useState("");
  const [repairDamage, setRepairDamage] = useState("");
  const [repairOutcome, setRepairOutcome] = useState("");
  const [repairAuthorized, setRepairAuthorized] = useState("");
  const [qtyUnit, setQtyUnit] = useState(null);
  const [qtyOccurredAt, setQtyOccurredAt] = useState(() => todayKey());
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [qtyValue, setQtyValue] = useState("");
  const [qtyError, setQtyError] = useState("");
  const [qtyStockEntry, setQtyStockEntry] = useState("ingreso");
  const [qtyEntryNote, setQtyEntryNote] = useState("");
  const [qtyEntryPerson, setQtyEntryPerson] = useState("");
  const [obras, setObras] = useState([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [transferUnit, setTransferUnit] = useState(null);
  const [noVolvioUnit, setNoVolvioUnit] = useState(null);
  const [freshCodes, setFreshCodes] = useState([]);
  const [pieceName, setPieceName] = useState("");
  const [pieceMarca, setPieceMarca] = useState("");
  const [pieceCodigo, setPieceCodigo] = useState("");
  const [pieceIdentityStatus, setPieceIdentityStatus] = useState("identificada");
  const [pieceExtras, setPieceExtras] = useState([]);
  const [pieceNote, setPieceNote] = useState("");
  const [pieceDescription, setPieceDescription] = useState("");
  const [pieceBroken, setPieceBroken] = useState(false);
  const [pieceDamage, setPieceDamage] = useState("");
  const [pieceRepair, setPieceRepair] = useState("");
  const [pieceInside, setPieceInside] = useState("");
  const [innerQuantity, setInnerQuantity] = useState(false);
  const [measureUnit, setMeasureUnit] = useState(item?.unit || "unidad");
  const [piecePrefixChoice, setPiecePrefixChoice] = useState(item?.code_prefix || "");
  const [openGroups, setOpenGroups] = useState({});
  const [shedZones, setShedZones] = useState([]);
  const [moveUnit, setMoveUnit] = useState(null);
  const [shedMoveUnit, setShedMoveUnit] = useState(null);
  const [sheds, setSheds] = useState([]);
  const [moveTargets, setMoveTargets] = useState([]);
  const [moveTargetId, setMoveTargetId] = useState("");
  const [moveQuery, setMoveQuery] = useState("");
  const [moveWantsCode, setMoveWantsCode] = useState(false);
  const [moveCode, setMoveCode] = useState("");
  const [moveSuggestion, setMoveSuggestion] = useState("");
  const [moveError, setMoveError] = useState("");
  const [discardPiece, setDiscardPiece] = useState(null);
  const [discardPerson, setDiscardPerson] = useState("");
  const [discardAuthorized, setDiscardAuthorized] = useState("");
  const [discardReason, setDiscardReason] = useState("");
  const [discardModel, setDiscardModel] = useState("");
  const [discardParts, setDiscardParts] = useState([]);
  const [discardError, setDiscardError] = useState("");
  const [transformPiece, setTransformPiece] = useState(null);
  const [transformName, setTransformName] = useState("");
  const [transformPieces, setTransformPieces] = useState([""]);
  const [transformRest, setTransformRest] = useState(false);
  const [transformReason, setTransformReason] = useState("");
  const [transformError, setTransformError] = useState("");
  const [addingMore, setAddingMore] = useState(false);
  const [offerAnother, setOfferAnother] = useState(false);
  const [itemName, setItemName] = useState(item?.name || "");
  const [itemDescription, setItemDescription] = useState(item?.description || "");
  const [savingItemProfile, setSavingItemProfile] = useState(false);

  useEffect(() => {
    if (!isOpen || !item?.shed_id) {
      setShedZones([]);
      return;
    }
    let cancelled = false;
    getZones(item.shed_id)
      .then((data) => {
        if (!cancelled) setShedZones(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setShedZones([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, item?.shed_id]);

  useEffect(() => {
    if (!moveUnit || !moveWantsCode || !moveTargetId) {
      setMoveSuggestion("");
      return;
    }
    const target = moveTargets.find((row) => String(row.id) === String(moveTargetId));
    if (!target?.code_prefix) {
      setMoveSuggestion("");
      return;
    }
    let cancelled = false;
    getNextCodes(1, target.code_prefix)
      .then((data) => {
        if (!cancelled) setMoveSuggestion((data.codes || [])[0] || "");
      })
      .catch(() => {
        if (!cancelled) setMoveSuggestion("");
      });
    return () => {
      cancelled = true;
    };
  }, [moveUnit, moveWantsCode, moveTargetId, moveTargets]);

  const loadDepotZones = () => {
    if (!item?.id) return Promise.resolve();
    return getItemById(item.id)
      .then((res) => {
        const next = res?.item || res;
        setDepotZones(Array.isArray(next?.depot_zones) ? next.depot_zones : []);
      })
      .catch(() => {
        setDepotZones(Array.isArray(item?.depot_zones) ? item.depot_zones : []);
      });
  };

  const reload = () => {
    if (!item?.id) return Promise.resolve();
    return Promise.all([
      getItemUnits(item.id, "all").then((data) => {
        const next = data.units || [];
        setUnits(next);
        setTrackUnits(Boolean(data.track_units));
        setConsumable(Boolean(data.is_consumable));
        setRepairable(Boolean(data.is_repairable));
        setInnerQuantity(Boolean(data.inner_quantity));
        setMissingAmount(Number(data.missing_amount) || 0);
        if (data.unit) setMeasureUnit(data.unit);
      }),
      loadDepotZones(),
    ]);
  };

  useEffect(() => {
    setItemName(item?.name || "");
    setItemDescription(item?.description || "");
  }, [item?.id, item?.name, item?.description]);

  const saveItemProfile = async () => {
    const name = itemName.trim();
    if (!item?.id || !name || savingItemProfile) return;
    setSavingItemProfile(true);
    setError("");
    try {
      const saved = await updateItemProfile(item.id, {
        name,
        description: itemDescription,
      });
      const next = {
        name: saved?.name || name,
        description: saved?.description || "",
      };
      setItemName(next.name);
      setItemDescription(next.description);
      onChanged?.(next);
    } catch (err) {
      setError(err.message || "No se pudo guardar la subcategoría");
    } finally {
      setSavingItemProfile(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !item?.id) return;
    setError("");
    setActionUnit(null);
    setQtyUnit(null);
    setStockModalOpen(false);
    setQtyOccurredAt(todayKey());
    setMoveUnit(null);
    setDiscardPiece(null);
    getObras()
      .then((data) => setObras(Array.isArray(data) ? data : []))
      .catch(() => setObras([]));
    setFreshCodes([]);
    setPieceName("");
    setPieceMarca("");
    setPieceCodigo("");
    setPieceExtras([]);
    setPieceNote("");
    setPieceDescription("");
    setPieceBroken(false);
    setPieceDamage("");
    setPieceRepair("");
    setPieceInside("");
    setAddingMore(false);
    setOfferAnother(false);
    setCodeFilter(focusCode || "");
    setTrackUnits(Boolean(item.track_units));
    setConsumable(Boolean(item.is_consumable));
    setRepairable(Boolean(item.is_repairable));
    setInnerQuantity(Boolean(item.inner_quantity));
    setMeasureUnit(item.unit || "unidad");
    setPiecePrefixChoice(item.code_prefix || "");
    setOpenGroups({});
    setMissingAmount(Number(item.missing_amount) || 0);
    setDepotZones(Array.isArray(item.depot_zones) ? item.depot_zones : []);
    setShowUnplaced(false);
    let cancelled = false;
    setLoading(true);
    loadDepotZones();
    getItemUnits(item.id, "all")
      .then((data) => {
        if (cancelled) return;
        setUnits(data.units || []);
        setTrackUnits(Boolean(data.track_units));
        setConsumable(Boolean(data.is_consumable));
        setRepairable(Boolean(data.is_repairable));
        setInnerQuantity(Boolean(data.inner_quantity ?? item.inner_quantity));
        setMissingAmount(Number(data.missing_amount) || 0);
        if (data.unit) setMeasureUnit(data.unit);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "No se pudo abrir el detalle");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, item?.id, focusCode]);

  const knownPrefixes = useMemo(() => {
    const list = [];
    const push = (value) => {
      const prefix = codePrefixOf(value);
      if (prefix && !list.includes(prefix)) list.push(prefix);
    };
    if (item?.code_prefix) push(item.code_prefix);
    units.forEach((unit) => push(unit.code));
    return list;
  }, [units, item?.code_prefix]);

  const showPieceForm = isOpen && trackUnits && !offerAnother && (units.length === 0 || addingMore);
  const pieceCode = useCodePreview(showPieceForm ? [piecePrefixChoice] : [], units.length)[0] || "";

  useEffect(() => {
    if (piecePrefixChoice || !knownPrefixes.length) return;
    setPiecePrefixChoice(knownPrefixes[0]);
  }, [piecePrefixChoice, knownPrefixes]);

  const savePiece = async () => {
    if (!item?.id) return;
    const problem = prefixProblem(piecePrefixChoice);
    if (problem) {
      setFeedback({ type: "error", message: problem });
      return;
    }
    if (!pieceName.trim()) {
      setFeedback({ type: "error", message: "El nombre de la pieza es obligatorio" });
      return;
    }
    const fichaPieza = pideFicha(item);
    const pieceIdentity = {
      name: pieceName,
      marca: pieceMarca,
      codigo: pieceCodigo,
      extras: pieceExtras,
      identity_status: pieceIdentityStatus,
    };
    if (fichaPieza && !identidadCompleta(pieceIdentity)) {
      setFeedback({
        type: "error",
        message: identidadFaltaMensaje(pieceIdentity) || "Completá la identidad de la pieza",
      });
      return;
    }
    const inside = parseInt(pieceInside, 10);
    if (innerQuantity && (!inside || inside < 1)) {
      setError("Indicá cuántos hay adentro");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await addPiece(item.id, {
        prefix: cleanPrefix(piecePrefixChoice),
        name: pieceName.trim(),
        description: pieceDescription.trim(),
        observation: pieceNote.trim(),
        is_broken: pieceBroken,
        damage_note: pieceBroken ? pieceDamage.trim() : "",
        repair_note: pieceBroken ? pieceRepair.trim() : "",
        ...(innerQuantity ? { quantity: inside } : {}),
        ...(fichaPieza ? identidadPayload({ marca: pieceMarca, codigo: pieceCodigo, extras: pieceExtras, identity_status: pieceIdentityStatus }) : {}),
      });
      setPieceName("");
      setPieceMarca("");
      setPieceCodigo("");
      setPieceExtras([]);
      setPieceNote("");
    setPieceDescription("");
      setPieceBroken(false);
      setPieceDamage("");
      setPieceRepair("");
      setPieceInside("");
      setOfferAnother(true);
      setAddingMore(false);
      await reload();
      onChanged?.();
    } catch (err) {
      setError(err.message || "No se pudo agregar la pieza");
    } finally {
      setBusy(false);
    }
  };

  const visibleUnits = useMemo(() => {
    const query = codeFilter.trim().toLowerCase();
    if (!query) return units;
    return units.filter((unit) => {
      const code = (unit.code || "").toLowerCase();
      const name = (unit.name || "").toLowerCase();
      return code.includes(query) || name.includes(query);
    });
  }, [units, codeFilter]);
  const inStock = useMemo(() => visibleUnits.filter((unit) => {
    if (unit.status === "consumida" || unit.status === "preparada") return false;
    if (innerQuantity) {
      const reserved = Number(unit.reserved || 0);
      const available = unit.available != null ? Number(unit.available) : Number(unit.quantity || 0) - reserved;
      return available > 0;
    }
    return unit.status === "en_stock";
  }), [visibleUnits, innerQuantity]);
  const onSite = useMemo(() => visibleUnits.filter((unit) => {
    if (unit.status === "consumida") return false;
    if (innerQuantity) {
      return (unit.out_places || []).some((row) => row.place !== REPAIR_PLACE && row.quantity > 0);
    }
    return unit.status === "retirada";
  }), [visibleUnits, innerQuantity]);
  const inRepair = useMemo(() => visibleUnits.filter((unit) => {
    if (unit.status === "consumida") return false;
    if (innerQuantity) return repairAmountOf(unit) > 0;
    return unit.status === "fuera_de_servicio";
  }), [visibleUnits, innerQuantity]);
  const used = useMemo(() => visibleUnits.filter((unit) => unit.status === "consumida"), [visibleUnits]);
  const showUsed = consumable || used.length > 0;

  if (!isOpen || !item) return null;

  const openRetire = (unit, opts = {}) => {
    setPopupPlace("");
    setPopupPerson("");
    setPopupNote("");
    setPopupOccurredAt(todayKey());
    setPopupError("");
    setPopupAmount("");
    setRetireScope("parcial");
    setRetireRepair(false);
    setRetireInShed(false);
    setRetireDiscard(Boolean(opts.discard));
    setActionUnit({ unit, kind: "retire" });
  };

  const openReturn = (unit, fromRepair = false) => {
    const obra = (unit.out_places || []).find((row) => row.place !== REPAIR_PLACE && row.quantity > 0);
    setReturnFromRepair(fromRepair);
    setRepairFixed("");
    setRepairFix("");
    setRepairDamage("");
    setRepairOutcome("");
    setRepairAuthorized("");
    setPopupPlace(fromRepair ? REPAIR_PLACE : (obra?.place || lastRetiroPlace(unit)));
    setPopupPerson("");
    setPopupNote("");
    setPopupOccurredAt(todayKey());
    setPopupError("");
    setPopupAmount(1);
    setActionUnit({ unit, kind: "return" });
  };

  const retireUsedInShed = actionUnit?.kind === "retire" && consumable && retireInShed && !retireRepair && !retireDiscard;
  const throwingAway = actionUnit?.kind === "retire" && consumable && retireDiscard && !retireRepair;

  const handleRetiro = async () => {
    const unit = actionUnit?.unit;
    if (!unit) return;
    const inShed = retireUsedInShed;
    const discarding = throwingAway;
    if (discarding && !popupNote.trim()) {
      setPopupError("Contá por qué se tira");
      return;
    }
    if (!retireRepair && !inShed && !discarding && !popupPlace.trim()) {
      setPopupError("Elegí una obra");
      return;
    }
    if (!popupPerson.trim()) {
      setPopupError(discarding ? "Indicá quién lo tira" : inShed ? "Indicá quién lo usó" : "Indicá quién lo retira");
      return;
    }
    const max = actionUnit.unit.available != null
      ? Number(actionUnit.unit.available)
      : Math.max(0, Number(actionUnit.unit.quantity || 0) - Number(actionUnit.unit.reserved || 0));
    const amount = !innerQuantity
      ? 1
      : max <= 1 || retireScope === "total"
        ? max
        : parseInt(popupAmount, 10);
    if (innerQuantity && (!amount || amount < 1 || amount > max)) {
      setPopupError(`Podés retirar hasta ${max}`);
      return;
    }
    setBusy(true);
    setPopupError("");
    try {
      await retirarItem({
        itemId: item.id,
        amount,
        place: retireRepair ? REPAIR_PLACE : inShed || discarding ? "" : popupPlace.trim(),
        personWhoTook: popupPerson.trim(),
        codes: [unit.code],
        noReturn: retireRepair ? false : consumable,
        repair: retireRepair,
        occurredAt: popupOccurredAt || todayKey(),
        ...(inShed ? { inShed: true } : {}),
        ...(discarding ? { discard: true } : {}),
        ...(popupNote.trim() ? { note: popupNote.trim() } : {}),
      });
      setActionUnit(null);
      setFeedback({
        type: "success",
        message: retireRepair
          ? "Se mandó a reparación."
          : discarding
            ? "Se tiró."
            : inShed
              ? "Quedó como usado en el galpón."
              : "Se retiró.",
      });
      await reload();
      onChanged?.();
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudo retirar" });
    } finally {
      setBusy(false);
    }
  };

  const handleReturn = async () => {
    const unit = actionUnit?.unit;
    if (!unit) return;
    if (!popupPlace.trim()) {
      setPopupError("Indicá la obra desde la que vuelve");
      return;
    }
    if (!popupPerson.trim()) {
      setPopupError("Indicá quién lo devuelve");
      return;
    }
    if (returnFromRepair) {
      if (repairFixed !== "yes" && repairFixed !== "no") {
        setPopupError("Indicá si se arregló");
        return;
      }
      if (repairFixed === "yes" && !repairFix.trim()) {
        setPopupError("Contá qué le hicieron");
        return;
      }
      if (repairFixed === "no" && !repairDamage.trim()) {
        setPopupError("Contá cuál es el error");
        return;
      }
      if (repairFixed === "no" && repairOutcome !== "depot" && repairOutcome !== "discard") {
        setPopupError("Indicá si se puede reparar o se tira");
        return;
      }
      if (repairFixed === "no" && repairOutcome === "discard" && !repairAuthorized.trim()) {
        setPopupError("Indicá quién autoriza tirarla");
        return;
      }
    }
    const discarding = returnFromRepair && repairFixed === "no" && repairOutcome === "discard";
    const amount = innerQuantity ? parseInt(popupAmount, 10) : 1;
    const max = returnFromRepair
      ? repairAmountOf(actionUnit.unit)
      : (actionUnit.unit.out_quantity || 0) - repairAmountOf(actionUnit.unit);
    if (!discarding && innerQuantity && (!amount || amount < 1 || amount > max)) {
      setPopupError(`Podés devolver hasta ${max}`);
      return;
    }
    setBusy(true);
    setPopupError("");
    try {
      await devolverItem({
        itemId: item.id,
        amount: discarding ? 1 : amount,
        place: popupPlace.trim(),
        personWhoReturned: popupPerson.trim(),
        codes: [unit.code],
        occurredAt: popupOccurredAt || todayKey(),
        ...(popupNote.trim() ? { note: popupNote.trim() } : {}),
        ...(returnFromRepair ? {
          fixed: repairFixed === "yes",
          ...(repairFixed === "yes" ? { fix_note: repairFix.trim() } : {
            damage_note: repairDamage.trim(),
            outcome: repairOutcome,
            ...(repairOutcome === "discard" ? { authorized_by: repairAuthorized.trim() } : {}),
          }),
        } : {}),
      });
      setActionUnit(null);
      setFeedback({
        type: "success",
        message: discarding
          ? "Se tiró."
          : repairFixed === "yes"
            ? "Volvió al depósito y quedó arreglada."
            : returnFromRepair
              ? "Volvió al depósito y quedó rota."
              : "Se devolvió al depósito.",
      });
      await reload();
      onChanged?.();
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudo devolver" });
    } finally {
      setBusy(false);
    }
  };

  const printCodes = (codes) => {
    printLabels(item.name, codes, item.category || "");
  };

  const emptySalvage = () => ({ name: "", part_number: "", quantity: "1", modelos: "", observation: "", place: "" });

  const openTransform = (unit) => {
    setTransformPiece(unit);
    setTransformName(unit?.name || "");
    setTransformPieces([""]);
    setTransformRest(false);
    setTransformReason("");
    setTransformError("");
  };

  const saveTransform = async (event) => {
    event.preventDefault();
    if (!transformPiece || busy) return;
    const name = transformName.trim();
    const pieces = transformPieces.map((value) => value.trim()).filter(Boolean);
    if (!name) {
      setTransformError("El nombre es obligatorio");
      return;
    }
    if (name === (transformPiece.name || "") && pieces.length === 0 && !transformRest) {
      setTransformError("Cambiá el nombre o sumá una pieza");
      return;
    }
    if (transformRest && !transformReason.trim()) {
      setTransformError("Contá por qué se tira el resto");
      return;
    }
    setBusy(true);
    setTransformError("");
    try {
      const result = await transformUnit(transformPiece.id, {
        name,
        pieces: pieces.map((entry) => ({ name: entry })),
        discard: transformRest,
        reason: transformReason.trim(),
      });
      const added = (result?.pieces || []).map((row) => `${row.code} ${row.name}`).join(" y ");
      const extra = added ? ` Se sumó ${added}.` : "";
      const dumped = result?.discarded ? " El resto se tiró y el stock no baja." : "";
      setTransformPiece(null);
      setFeedback({
        type: "success",
        message: `${result?.code || transformPiece.code} ahora es ${result?.name || name}.${extra}${dumped}`,
      });
      await reload();
      onChanged?.();
    } catch (err) {
      setTransformError(err.message || "No se pudo transformar");
    } finally {
      setBusy(false);
    }
  };

  const openDiscard = (unit) => {
    setDiscardPiece(unit);
    setDiscardPerson("");
    setDiscardAuthorized("");
    setDiscardReason("");
    setDiscardModel(unit?.modelo || "");
    setDiscardParts([]);
    setDiscardError("");
  };

  const saveDiscard = async (event) => {
    event.preventDefault();
    if (!discardPiece || busy) return;
    if (!discardPerson.trim() || !discardAuthorized.trim()) {
      setDiscardError("Indicá quién la tira y quién autoriza");
      return;
    }
    if (!discardReason.trim()) {
      setDiscardError("Contá por qué se tira");
      return;
    }
    const salvaged = [];
    for (const row of discardParts) {
      const name = row.name.trim();
      const part = row.part_number.trim();
      const observation = (row.observation || "").trim();
      const place = (row.place || "").trim();
      const modelos = row.modelos.split(",").map((entry) => entry.trim()).filter(Boolean);
      if (!name && !part && modelos.length === 0 && !observation && !place) continue;
      if (!name) {
        setDiscardError("Cada repuesto rescatado necesita un nombre");
        return;
      }
      const quantity = parseInt(row.quantity, 10);
      salvaged.push({
        name,
        part_number: part,
        quantity: quantity > 0 ? quantity : 1,
        modelos,
        observation,
        place,
      });
    }
    setBusy(true);
    setDiscardError("");
    try {
      const result = await discardUnit(discardPiece.id, {
        person: discardPerson.trim(),
        authorized_by: discardAuthorized.trim(),
        reason: discardReason.trim(),
        modelo: discardModel.trim(),
        repuestos: salvaged,
      });
      setDiscardPiece(null);
      setFeedback({
        type: "success",
        message: `Se tiró. El código quedó ${result?.code || "marcado como tirado"}.`,
      });
      await reload();
      onChanged?.();
    } catch (err) {
      setDiscardError(err.message || "No se pudo tirar");
    } finally {
      setBusy(false);
    }
  };

  const openCategoryMove = (unit) => {
    setMoveUnit(unit);
    setMoveTargetId("");
    setMoveQuery("");
    setMoveWantsCode(false);
    setMoveCode("");
    setMoveSuggestion("");
    setMoveError("");
    getAllItems()
      .then((rows) => {
        const list = (Array.isArray(rows) ? rows : [])
          .filter((row) => row.track_units && row.id !== item.id && Boolean(row.inner_quantity) === Boolean(innerQuantity))
          .map((row) => ({ id: row.id, name: row.name || "", code_prefix: row.code_prefix || "" }))
          .sort((a, b) => a.name.localeCompare(b.name, "es"));
        setMoveTargets(list);
      })
      .catch(() => setMoveTargets([]));
  };

  const moveMatches = moveTargets.filter((row) => row.name.toLowerCase().includes(moveQuery.trim().toLowerCase()));
  const moveTarget = moveTargets.find((row) => String(row.id) === String(moveTargetId));

  const saveCategoryMove = async (event) => {
    event.preventDefault();
    if (!moveUnit || busy) return;
    if (!moveTargetId) {
      setMoveError("Elegí la subcategoría");
      return;
    }
    if (moveWantsCode && moveCode.trim() === "") {
      setMoveError("Escribí el código");
      return;
    }
    setBusy(true);
    setMoveError("");
    try {
      const result = await moveUnitSubcategory(item.id, moveUnit.id, {
        target_item_id: Number(moveTargetId),
        ...(moveWantsCode ? { code: moveCode.trim() } : {}),
      });
      const targetName = result?.target_name || "la otra subcategoría";
      const emptyNote = result?.source_empty
        ? " Esta subcategoría quedó vacía. La podés eliminar desde Inventario."
        : "";
      setMoveUnit(null);
      setFeedback({ type: "success", message: `Quedó en ${targetName}.${emptyNote}` });
      await reload();
      onChanged?.();
    } catch (err) {
      setMoveError(err.message || "No se pudo cambiar de categoría");
    } finally {
      setBusy(false);
    }
  };

  const openShedMove = async (unit) => {
    try {
      const list = sheds.length ? sheds : await getSheds();
      if (!list.some((shed) => Number(shed.id) !== Number(item.shed_id))) {
        setFeedback({ type: "error", message: "No hay otro depósito al que mandarla." });
        return;
      }
      setSheds(list);
      setShedMoveUnit(unit);
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudieron cargar los depósitos" });
    }
  };

  const openTransfer = (unit) => {
    let places = (unit.out_places || [])
      .filter((row) => row.place && row.place !== REPAIR_PLACE && row.quantity > 0)
      .map((row) => ({
        place: row.place,
        pending_amount: innerQuantity ? row.quantity : 1,
      }));
    if (!innerQuantity && places.length === 0) {
      const place = lastRetiroPlace(unit);
      if (place) places = [{ place, pending_amount: 1 }];
    }
    setTransferUnit({
      code: unit.code,
      places,
      fromPlace: places.length === 1 ? places[0].place : "",
    });
  };

  const openNoVolvio = (unit) => {
    let places = (unit.out_places || [])
      .filter((row) => row.place && row.place !== REPAIR_PLACE && row.quantity > 0)
      .map((row) => ({
        place: row.place,
        pending_amount: innerQuantity ? row.quantity : 1,
      }));
    if (!innerQuantity && places.length === 0) {
      const obra = lastRetiroPlace(unit);
      if (obra) places = [{ place: obra, pending_amount: 1 }];
    }
    setNoVolvioUnit({
      code: unit.code,
      places,
    });
  };

  const section = (title, list, place) => {
    const shown = innerQuantity && place === "depot"
      ? list.reduce((sum, unit) => sum + (unit.quantity || 0), 0)
      : innerQuantity && place === "obra"
        ? list.reduce((sum, unit) => {
            return sum + (unit.out_places || [])
              .filter((row) => row.place !== REPAIR_PLACE)
              .reduce((innerSum, row) => innerSum + (row.quantity || 0), 0);
          }, 0)
        : innerQuantity && place === "repair"
          ? list.reduce((sum, unit) => sum + repairAmountOf(unit), 0)
          : list.length;
    return (
    <section className="mb-4">
      <h6 className="mb-2">
        {title} <span className="text-secondary fw-normal">({shown}{isMetro(measureUnit) && place !== "used" ? " m" : ""})</span>
      </h6>
      {list.length === 0 ? (
        <div className="text-secondary small">No hay piezas en esta sección.</div>
      ) : (
        (() => {
          const groups = [];
          const byPrefix = new Map();
          list.forEach((unit) => {
            const prefix = codePrefixOf(unit.code) || "Sin prefijo";
            if (!byPrefix.has(prefix)) {
              const group = { prefix, units: [], sample: unit.name || "" };
              byPrefix.set(prefix, group);
              groups.push(group);
            } else if (!byPrefix.get(prefix).sample && unit.name) {
              byPrefix.get(prefix).sample = unit.name;
            }
            byPrefix.get(prefix).units.push(unit);
          });
          const filtering = Boolean(codeFilter.trim());
          const groupCount = (group) => {
            if (innerQuantity && place === "depot") {
              return group.units.reduce((sum, unit) => sum + (unit.quantity || 0), 0);
            }
            if (innerQuantity && place === "obra") {
              return group.units.reduce((sum, unit) => sum + (unit.out_places || [])
                .filter((row) => row.place !== REPAIR_PLACE)
                .reduce((innerSum, row) => innerSum + (row.quantity || 0), 0), 0);
            }
            if (innerQuantity && place === "repair") {
              return group.units.reduce((sum, unit) => sum + repairAmountOf(unit), 0);
            }
            return group.units.length;
          };
          return groups.map((group) => {
            const key = `${place}:${group.prefix}`;
            const expanded = filtering || groups.length <= 1 || Boolean(openGroups[key]);
            return (
              <div key={key}>
                {groups.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-light border w-100 text-start mb-2"
                    onClick={() => {
                      if (filtering) return;
                      setOpenGroups((prev) => ({ ...prev, [key]: !expanded }));
                    }}
                  >
                    <span className="fw-semibold">{group.prefix}</span>
                    {group.sample ? ` · ${group.sample}` : ""}
                    <span className="text-secondary"> ({groupCount(group)}{isMetro(measureUnit) && place !== "used" ? " m" : ""})</span>
                  </button>
                )}
                {expanded && group.units.map((unit) => (
                  <PieceCard
                    key={`${place}-${unit.id}`}
                    unit={unit}
                    item={{ ...item, inner_quantity: innerQuantity, unit: measureUnit, is_consumable: consumable, is_repairable: repairable }}
                    place={place}
                    selectable={false}
                    selected={false}
                    onToggle={() => {}}
                    onReload={() => {
                      reload().catch((err) => setError(err.message || "No se pudo actualizar"));
                    }}
                    onRetire={openRetire}
                    onPrepare={
                      place === "depot" && onAddToPreparado
                        ? (unit) =>
                            onAddToPreparado({
                              itemId: item.id,
                              quantity: 1,
                              code: unit.code,
                              unitId: unit.id,
                              label: unit.name || unit.code || item.name,
                            })
                        : undefined
                    }
                    onDevolver={place === "repair" ? (unit) => openReturn(unit, true) : (unit) => openReturn(unit, false)}
                    onNoVolvio={place === "obra" ? openNoVolvio : undefined}
                    onTransfer={place === "obra" && !consumable ? openTransfer : undefined}
                    onShowHistory={setHistoryUnit}
                    onChangeCategory={openCategoryMove}
                    onMoveShed={openShedMove}
                    onDiscard={openDiscard}
                    onTransform={openTransform}
                    zones={shedZones}
                    homeZoneId={item?.zone_id}
                    isAdmin={isAdmin}
                    onEditQuantity={(next) => {
                      setQtyValue(next.quantity == null ? "" : String(next.quantity));
                      setQtyError("");
                      setQtyStockEntry("ingreso");
                      setQtyEntryNote("");
                      setQtyEntryPerson("");
                      setQtyOccurredAt(todayKey());
                      setQtyUnit(next);
                    }}
                    returning={busy}
                    onFeedback={setFeedback}
                  />
                ))}
              </div>
            );
          });
        })()
      )}
      {isAdmin && innerQuantity && (
        <div className="mt-2">
          <button
            type="button"
            className="btn btn-sm btn-outline-primary"
            onClick={() => setStockModalOpen(true)}
          >
            Actualizar stock
          </button>
          <div className="form-text">
            Para cargar o reactivar códigos (también si están usados).
          </div>
        </div>
      )}
    </section>
    );
  };

  const historyRows = [...(historyUnit?.history || [])].reverse();

  return (
    <>
    <div
      className="modal show d-block fade"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0,0,0,0.5)" }}
      onClick={onClose}
    >
      <div
        className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-content rounded shadow-lg">
          <div className="modal-header">
            <div>
              <h5 className="modal-title mb-0">{itemName || item.name}</h5>
              <div className="text-secondary small">
                {item.category}
                {isAdmin && item?.id ? (
                  <>
                    {" · "}
                    <Link
                      to={`/admin/reportes?tab=analisis&view=consumo&item=${item.id}`}
                      onClick={onClose}
                    >
                      Ver consumo
                    </Link>
                  </>
                ) : null}
              </div>
            </div>
            <button type="button" className="btn-close" aria-label="Cerrar" onClick={onClose}></button>
          </div>
          <div className="modal-body">
            {error && <div className="alert alert-danger py-2">{error}</div>}
            <div className="border rounded p-3 mb-3">
              <div className="mb-2">
                <label className="form-label" htmlFor="detail-item-name">Nombre</label>
                <input
                  id="detail-item-name"
                  className="form-control"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                />
              </div>
              <div className="mb-2">
                <label className="form-label" htmlFor="detail-item-description">Descripción</label>
                <textarea
                  id="detail-item-description"
                  className="form-control"
                  rows="2"
                  value={itemDescription}
                  onChange={(e) => setItemDescription(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline-primary"
                disabled={
                  savingItemProfile
                  || !itemName.trim()
                  || (
                    itemName.trim() === (item?.name || "").trim()
                    && (itemDescription || "").trim() === (item?.description || "").trim()
                  )
                }
                onClick={saveItemProfile}
              >
                Guardar subcategoría
              </button>
            </div>
            {loading ? (
              <div className="text-center py-4">
                <div className="spinner-border text-primary" role="status">
                  <span className="visually-hidden">Cargando...</span>
                </div>
              </div>
            ) : !trackUnits ? (
              <div>
                {missingAmount > 0 && (
                  <div className="alert alert-warning py-2 d-flex justify-content-between align-items-center gap-2">
                    <span>
                      {missingAmount}{measureMark(measureUnit)} sin ubicar: no {missingAmount === 1 ? "está" : "están"} en depósito ni pendientes en una obra.
                    </span>
                    <button type="button" className="btn btn-sm btn-outline-dark" onClick={() => setShowUnplaced(true)}>
                      Resolver
                    </button>
                  </div>
                )}
                <p className="mb-2">
                  <strong>{item.actualAmount ?? 0}{measureMark(measureUnit)} en depósito.</strong> Este grupo se lleva por cantidad.
                  El retiro sigue siendo un número, no una pieza.
                </p>
                {depotZones.length > 0 && (
                  <ul className="list-unstyled small mb-2">
                    {depotZones.map((row) => (
                      <li key={row.zone_id}>
                        {row.zone_name}: {row.quantity}{measureMark(measureUnit)}
                      </li>
                    ))}
                  </ul>
                )}
                {onAddToPreparado && Number(item.actualAmount || 0) > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary mb-2"
                    onClick={() =>
                      onAddToPreparado({
                        itemId: item.id,
                        quantity: 1,
                        label: item.name,
                      })
                    }
                  >
                    Preparar para retirar
                  </button>
                )}
                <p className="text-secondary small mb-0">
                  Para pasarlo a códigos, un administrador lo cambia en Actualizar stock.
                </p>
              </div>
            ) : (
              <>
                {freshCodes.length > 0 && (
                  <div className="alert alert-success d-flex justify-content-between align-items-center gap-2">
                    <span>Identificadas: {freshCodes.join(", ")}</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-success"
                      onClick={() => printCodes(freshCodes)}
                    >
                      Imprimir etiquetas
                    </button>
                  </div>
                )}
                {inStock.length > 0 && (
                  <div className="d-flex justify-content-end mb-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      onClick={() =>
                        printCodes(inStock.map((unit) => unit.code))
                      }
                    >
                      Imprimir etiquetas
                    </button>
                  </div>
                )}
                {(units.length === 0 || addingMore || offerAnother) && (
                  <div className="border rounded p-3 mb-3">
                    {offerAnother ? (
                      <>
                        <p className="mb-2">Se agregó la pieza. ¿Agregar otra?</p>
                        <div className="d-flex gap-2">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              setOfferAnother(false);
                              setAddingMore(true);
                              setPieceName("");
                              setPieceMarca("");
                              setPieceCodigo("");
                              setPieceExtras([]);
                              setPieceNote("");
    setPieceDescription("");
                              setPieceBroken(false);
                              setPieceDamage("");
                              setPieceRepair("");
                              setPieceInside("");
                            }}
                          >
                            Sí
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline-secondary btn-sm"
                            onClick={() => {
                              setOfferAnother(false);
                              setAddingMore(false);
                            }}
                          >
                            No
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="mb-2">
                          <strong>{item.category}</strong> · {item.name}
                          {units.length === 0 ? " está en 0." : ""}
                        </p>
                        <div className="mb-2">
                          <label className="form-label mb-1">Tipo de pieza</label>
                          <input
                            className="form-control"
                            style={{ maxWidth: 180 }}
                            list="detail-piece-prefixes"
                            value={piecePrefixChoice}
                            placeholder="AM-B"
                            maxLength={12}
                            onChange={(e) => setPiecePrefixChoice(e.target.value.toUpperCase())}
                          />
                          <datalist id="detail-piece-prefixes">
                            {knownPrefixes.map((prefix) => (
                              <option key={prefix} value={prefix} />
                            ))}
                          </datalist>
                          <div className="form-text">
                            Solo lo que distingue a la pieza, por ejemplo AM-B. El año y el número se ponen solos.
                          </div>
                          <CodePreview prefix={piecePrefixChoice} code={pieceCode} />
                        </div>
                        <div className="mb-2">
                          {pideFicha(item) ? (
                            <IdentidadHerramienta
                              name={pieceName}
                              marca={pieceMarca}
                              codigo={pieceCodigo}
                              extras={pieceExtras}
                              identity_status={pieceIdentityStatus}
                              onChange={(patch) => {
                                if ("name" in patch) setPieceName(patch.name);
                                if ("marca" in patch) setPieceMarca(patch.marca);
                                if ("codigo" in patch) setPieceCodigo(patch.codigo);
                                if ("extras" in patch) setPieceExtras(patch.extras);
                                if ("identity_status" in patch) setPieceIdentityStatus(patch.identity_status);
                              }}
                            />
                          ) : (
                            <>
                              <label className="form-label mb-1">Nombre de la pieza</label>
                              <input
                                className="form-control"
                                value={pieceName}
                                placeholder="Amoladora chica Makita verde"
                                onChange={(e) => setPieceName(e.target.value)}
                              />
                            </>
                          )}
                        </div>
                        {innerQuantity && (
                          <div className="mb-2">
                            <label className="form-label mb-1">{isMetro(measureUnit) ? "Cuántos metros hay" : "Cuántos hay adentro"}</label>
                            <NumberInput
                              min="1"
                              className="form-control"
                              value={pieceInside}
                              onChange={(e) => setPieceInside(e.target.value)}
                            />
                          </div>
                        )}
                        <div className="mb-2">
                          <label className="form-label mb-1">Descripción</label>
                          <textarea
                            className="form-control"
                            rows="2"
                            value={pieceDescription}
                            placeholder="Qué es, para reconocerlo. No es una observación."
                            onChange={(e) => setPieceDescription(e.target.value)}
                          />
                        </div>
                        <div className="mb-2">
                          <label className="form-label mb-1">Observación</label>
                          <textarea
                            className="form-control"
                            rows="2"
                            value={pieceNote}
                            placeholder="Una nota de esta pieza, si hace falta"
                            onChange={(e) => setPieceNote(e.target.value)}
                          />
                        </div>
                        <div className="form-check mb-2">
                          <input
                            id="detail-piece-broken"
                            type="checkbox"
                            className="form-check-input"
                            checked={pieceBroken}
                            onChange={(e) => setPieceBroken(e.target.checked)}
                          />
                          <label className="form-check-label" htmlFor="detail-piece-broken">Rota</label>
                        </div>
                        {pieceBroken && (
                          <>
                            <textarea
                              className="form-control mb-2"
                              rows="2"
                              placeholder="Qué le pasó"
                              value={pieceDamage}
                              onChange={(e) => setPieceDamage(e.target.value)}
                            />
                            <textarea
                              className="form-control mb-2"
                              rows="2"
                              placeholder="Qué habría que hacer"
                              value={pieceRepair}
                              onChange={(e) => setPieceRepair(e.target.value)}
                            />
                          </>
                        )}
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={busy || Boolean(prefixProblem(piecePrefixChoice)) || !pieceName.trim() || (innerQuantity && !(parseInt(pieceInside, 10) >= 1))}
                          onClick={savePiece}
                        >
                          Agregar
                        </button>
                      </>
                    )}
                  </div>
                )}
                <div className="mb-3">
                  <label className="form-label mb-1" htmlFor="detail-code-filter">Código o nombre</label>
                  <input
                    id="detail-code-filter"
                    className="form-control"
                    value={codeFilter}
                    placeholder="HOR-26-001 o el nombre"
                    onChange={(e) => setCodeFilter(e.target.value)}
                  />
                </div>
                {codeFilter.trim() && inStock.length + onSite.length + inRepair.length + used.length === 0 && (
                  <p className="text-secondary mb-3">No hay una pieza con ese código.</p>
                )}
                {(!codeFilter.trim() || inStock.length > 0) && section("En depósito", inStock, "depot")}
                {(!codeFilter.trim() || onSite.length > 0) && section("En obra", onSite, "obra")}
                {inRepair.length > 0 && section("Fuera de servicio", inRepair, "repair")}
                {showUsed && (!codeFilter.trim() || used.length > 0) && section("Usadas", used, "used")}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
    {transformPiece && (
      <div
        className="modal show d-block fade"
        tabIndex="-1"
        style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1060 }}
        onClick={() => !busy && setTransformPiece(null)}
      >
        <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable" onClick={(e) => e.stopPropagation()}>
          <form className="modal-content rounded shadow-lg" onSubmit={saveTransform}>
            <div className="modal-header">
              <h5 className="modal-title mb-0">Transformar {transformPiece.code}</h5>
              <button type="button" className="btn-close" aria-label="Cerrar" disabled={busy} onClick={() => setTransformPiece(null)} />
            </div>
            <div className="modal-body">
              <p className="mb-3">
                {transformPiece.code}{transformPiece.name ? ` · ${transformPiece.name}` : ""} sigue siendo una pieza.
                El stock no baja. Si se suma otra, esa lleva código nuevo. El resto que no sirve no cuenta como pieza.
              </p>
              <label className="form-label" htmlFor="transform-name">Este código pasa a llamarse</label>
              <input
                id="transform-name"
                className="form-control mb-3"
                value={transformName}
                disabled={busy}
                placeholder="Soga 10 m"
                onChange={(e) => setTransformName(e.target.value)}
              />
              <div className="d-flex justify-content-between align-items-center mb-2">
                <label className="form-label mb-0">Se suma otra</label>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={busy}
                  onClick={() => setTransformPieces((prev) => [...prev, ""])}
                >
                  Agregar
                </button>
              </div>
              {transformPieces.map((value, index) => (
                <div className="d-flex gap-2 mb-2" key={`transform-piece-${index}`}>
                  <input
                    className="form-control"
                    value={value}
                    disabled={busy}
                    placeholder="Soga 10 m"
                    onChange={(e) => setTransformPieces((prev) => prev.map((entry, entryIndex) => (
                      entryIndex === index ? e.target.value : entry
                    )))}
                  />
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    disabled={busy}
                    onClick={() => setTransformPieces((prev) => (
                      prev.length === 1 ? [""] : prev.filter((_, entryIndex) => entryIndex !== index)
                    ))}
                  >
                    Quitar
                  </button>
                </div>
              ))}
              <div className="form-check mt-3">
                <input
                  id="transform-rest"
                  type="checkbox"
                  className="form-check-input"
                  checked={transformRest}
                  disabled={busy}
                  onChange={(e) => setTransformRest(e.target.checked)}
                />
                <label className="form-check-label" htmlFor="transform-rest">El resto se tira</label>
              </div>
              <div className="form-text mb-2">No descuenta stock: esa parte no queda como pieza.</div>
              {transformRest && (
                <>
                  <label className="form-label" htmlFor="transform-reason">Por qué se tira el resto</label>
                  <textarea
                    id="transform-reason"
                    className="form-control"
                    rows="2"
                    value={transformReason}
                    disabled={busy}
                    placeholder="Por ejemplo, se cortó y el pedazo no sirve"
                    onChange={(e) => setTransformReason(e.target.value)}
                  />
                </>
              )}
              {transformError && <div className="alert alert-danger py-2 mt-3 mb-0">{transformError}</div>}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => setTransformPiece(null)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Guardando…" : "Transformar"}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
    {discardPiece && (
      <div
        className="modal show d-block fade"
        tabIndex="-1"
        style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1060 }}
        onClick={() => !busy && setDiscardPiece(null)}
      >
        <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable" onClick={(e) => e.stopPropagation()}>
          <form className="modal-content rounded shadow-lg" onSubmit={saveDiscard}>
            <div className="modal-header">
              <h5 className="modal-title mb-0">Tirar {discardPiece.code}</h5>
              <button type="button" className="btn-close" aria-label="Cerrar" disabled={busy} onClick={() => setDiscardPiece(null)}></button>
            </div>
            <div className="modal-body">
              <p className="mb-3">Deja de verse en el stock. El código pasa a empezar con TIRADO- y el anterior queda libre. Lo que se rescata queda en Repuestos y solo se ofrece si el código de pieza o el modelo coinciden.</p>
              <label className="form-label" htmlFor="discard-reason">Por qué se tira</label>
              <textarea
                id="discard-reason"
                className="form-control mb-3"
                rows="2"
                value={discardReason}
                disabled={busy}
                placeholder="Por ejemplo: se fundió el estator y sale más caro arreglarlo"
                onChange={(e) => setDiscardReason(e.target.value)}
              />
              <label className="form-label" htmlFor="discard-model">Modelo de esta máquina</label>
              <input
                id="discard-model"
                className="form-control mb-3"
                value={discardModel}
                disabled={busy}
                placeholder="Por ejemplo Skil 6070"
                onChange={(e) => setDiscardModel(e.target.value)}
              />
              <div className="d-flex justify-content-between align-items-center mb-2">
                <label className="form-label mb-0">Repuestos que se rescatan</label>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={busy}
                  onClick={() => setDiscardParts((prev) => [...prev, emptySalvage()])}
                >
                  Agregar
                </button>
              </div>
              {discardParts.length === 0 && (
                <div className="form-text mb-3">Se puede tirar sin rescatar nada.</div>
              )}
              {discardParts.map((row, index) => (
                <div className="border rounded p-2 mb-2" key={`salvage-${index}`}>
                  <div className="row g-2">
                    <div className="col-12 col-md-6">
                      <input
                        className="form-control form-control-sm"
                        placeholder="Qué es: carbones, switch, mandril, rotor"
                        value={row.name}
                        disabled={busy}
                        onChange={(e) => setDiscardParts((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, name: e.target.value } : entry
                        )))}
                      />
                    </div>
                    <div className="col-8 col-md-4">
                      <input
                        className="form-control form-control-sm"
                        placeholder="Código de pieza, si se conoce"
                        value={row.part_number}
                        disabled={busy}
                        onChange={(e) => setDiscardParts((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, part_number: e.target.value } : entry
                        )))}
                      />
                    </div>
                    <div className="col-4 col-md-2">
                      <input
                        className="form-control form-control-sm"
                        inputMode="numeric"
                        placeholder="Cant."
                        value={row.quantity}
                        disabled={busy}
                        onChange={(e) => setDiscardParts((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, quantity: e.target.value } : entry
                        )))}
                      />
                    </div>
                    <div className="col-12">
                      <input
                        className="form-control form-control-sm"
                        placeholder="En qué modelos entra, separados por coma. Por ejemplo Skil 6070, Skil 6460"
                        value={row.modelos}
                        disabled={busy}
                        onChange={(e) => setDiscardParts((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, modelos: e.target.value } : entry
                        )))}
                      />
                    </div>
                    <div className="col-12 col-md-6">
                      <input
                        className="form-control form-control-sm"
                        placeholder="Dónde queda"
                        value={row.place || ""}
                        disabled={busy}
                        onChange={(e) => setDiscardParts((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, place: e.target.value } : entry
                        )))}
                      />
                    </div>
                    <div className="col-12 col-md-6">
                      <input
                        className="form-control form-control-sm"
                        placeholder="Observación, por ejemplo en mal estado"
                        value={row.observation || ""}
                        disabled={busy}
                        onChange={(e) => setDiscardParts((prev) => prev.map((entry, entryIndex) => (
                          entryIndex === index ? { ...entry, observation: e.target.value } : entry
                        )))}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-link btn-sm px-0"
                    disabled={busy}
                    onClick={() => setDiscardParts((prev) => prev.filter((_, entryIndex) => entryIndex !== index))}
                  >
                    Quitar
                  </button>
                </div>
              ))}
              <label className="form-label mt-2">Quién la tira</label>
              <PersonPicker value={discardPerson} onChange={setDiscardPerson} disabled={busy} />
              <label className="form-label mt-3">Autorizado por</label>
              <PersonPicker value={discardAuthorized} onChange={setDiscardAuthorized} disabled={busy} />
              <div className="form-text mt-3">Fecha: {new Date().toLocaleDateString("es-AR")}</div>
              {discardError && <div className="alert alert-danger py-2 mt-3 mb-0">{discardError}</div>}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => setDiscardPiece(null)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-danger" disabled={busy}>
                Tirar
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
    {shedMoveUnit && (
      <SwitchShedModal
        item={item}
        isOpen
        onlyCode={shedMoveUnit.code}
        sheds={sheds}
        onClose={() => setShedMoveUnit(null)}
        refreshItems={() => {
          setFeedback({ type: "success", message: `${shedMoveUnit.code} pasó al otro depósito.` });
          reload();
          onChanged?.();
        }}
      />
    )}
    {moveUnit && (
      <div
        className="modal show d-block fade"
        tabIndex="-1"
        style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1060 }}
        onClick={() => !busy && setMoveUnit(null)}
      >
        <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
          <form className="modal-content rounded shadow-lg" onSubmit={saveCategoryMove}>
            <div className="modal-header">
              <h5 className="modal-title mb-0">Cambiar de categoría {moveUnit.code}</h5>
              <button type="button" className="btn-close" aria-label="Cerrar" disabled={busy} onClick={() => setMoveUnit(null)}></button>
            </div>
            <div className="modal-body">
              <label className="form-label">Subcategoría</label>
              <input
                className="form-control mb-2"
                placeholder="Buscar"
                value={moveQuery}
                onChange={(e) => {
                  const query = e.target.value;
                  setMoveQuery(query);
                  const found = moveTargets.filter((row) => row.name.toLowerCase().includes(query.trim().toLowerCase()));
                  if (found.length === 1) setMoveTargetId(String(found[0].id));
                }}
              />
              <div className="list-group" style={{ maxHeight: 220, overflowY: "auto" }}>
                {moveMatches.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className={`list-group-item list-group-item-action${String(row.id) === String(moveTargetId) ? " active" : ""}`}
                    onClick={() => setMoveTargetId(String(row.id))}
                  >
                    {row.name}
                  </button>
                ))}
                {moveMatches.length === 0 && (
                  <div className="list-group-item small app-muted">
                    {moveTargets.length === 0 ? "No hay otra subcategoría que cuente de la misma forma." : "No hay subcategorías con ese nombre."}
                  </div>
                )}
              </div>
              {moveTarget && <div className="form-text">Va a pasar a {moveTarget.name}.</div>}
              <div className="form-check mt-3">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="move-wants-code"
                  checked={moveWantsCode}
                  onChange={(e) => {
                    setMoveWantsCode(e.target.checked);
                    if (!e.target.checked) setMoveCode("");
                  }}
                />
                <label className="form-check-label" htmlFor="move-wants-code">Actualizar el código</label>
              </div>
              {moveWantsCode && (
                <>
                  <label className="form-label mt-3">Código nuevo</label>
                  <input
                    className="form-control"
                    value={moveCode}
                    onChange={(e) => setMoveCode(e.target.value)}
                  />
                  <div className="form-text">
                    {moveSuggestion
                      ? `Sugerencia: ${moveSuggestion}. No se cambia hasta que lo escribas.`
                      : "Escribí el código. No se cambia solo."}
                  </div>
                </>
              )}
              {moveError && <div className="alert alert-danger py-2 mt-3 mb-0">{moveError}</div>}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => setMoveUnit(null)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Pasar
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
    {qtyUnit && (
      <div
        className="modal show d-block fade"
        tabIndex="-1"
        style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1060 }}
        onClick={() => !busy && setQtyUnit(null)}
      >
        <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
          <div className="modal-content rounded shadow-lg">
            <div className="modal-header">
              <h5 className="modal-title mb-0">
                Actualizar cantidad {qtyUnit.code}
                {qtyUnit.name ? ` ${qtyUnit.name}` : ""}
              </h5>
              <button
                type="button"
                className="btn-close"
                aria-label="Cerrar"
                disabled={busy}
                onClick={() => setQtyUnit(null)}
              ></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (busy) return;
                if (qtyValue.trim() === "") {
                  setQtyError("Indicá la cantidad");
                  return;
                }
                const next = parseInt(qtyValue, 10);
                if (Number.isNaN(next) || next < 0) {
                  setQtyError("La cantidad no puede ser negativa");
                  return;
                }
                setBusy(true);
                setQtyError("");
                try {
                  await updateItem(item.id, {
                    quantity: 0,
                    action: "add",
                    contents: [{ id: qtyUnit.id, quantity: next }],
                    stock_entry: qtyStockEntry || "ingreso",
                    entry_note: qtyEntryNote || undefined,
                    entry_person: qtyEntryPerson || undefined,
                    ...((qtyStockEntry || "ingreso") === "ingreso"
                      ? { occurredAt: qtyOccurredAt || todayKey() }
                      : {}),
                  });
                  setQtyUnit(null);
                  await reload();
                  onChanged?.();
                } catch (err) {
                  setQtyError(err.message || "No se pudo actualizar la cantidad");
                } finally {
                  setBusy(false);
                }
              }}
            >
            <div className="modal-body">
              <label className="form-label">{isMetro(measureUnit) ? "Cuántos metros quedan en este código" : "Cuántos quedan en este código"}</label>
              <NumberInput
                min="0"
                className="form-control"
                value={qtyValue}
                onChange={(e) => setQtyValue(e.target.value)}
              />
              <div className="form-text mb-3">
                Cambia lo que hay en depósito. No crea otro código.
                {qtyUnit?.status === "consumida"
                  ? " Si estaba Usado, al poner cantidad vuelve al depósito con el mismo código."
                  : ""}
              </div>
              <div className="mb-3">
                <label className="form-label fw-bold">Tipo de carga</label>
                <select
                  className="form-select"
                  value={qtyStockEntry}
                  onChange={(e) => setQtyStockEntry(e.target.value)}
                  disabled={busy}
                >
                  <option value="ingreso">Ingreso (trajeron mercadería)</option>
                  <option value="ajuste">Ajuste (corrección, poco registro)</option>
                </select>
                <div className="form-text">
                  Si subís la cantidad, el ingreso aparece en el Historial.
                </div>
              </div>
              {qtyStockEntry === "ingreso" && (
                <>
                  <div className="mb-3">
                    <label className="form-label">Día del ingreso</label>
                    <input
                      type="date"
                      className="form-control"
                      value={qtyOccurredAt || todayKey()}
                      max={todayKey()}
                      disabled={busy}
                      onChange={(e) => setQtyOccurredAt(e.target.value || todayKey())}
                    />
                    <div className="form-text">Por defecto es hoy. Si entraron ayer, cambiá el día.</div>
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Quién lo trajo (opcional)</label>
                    <PersonPicker
                      value={qtyEntryPerson}
                      onChange={setQtyEntryPerson}
                      disabled={busy}
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label">Nota (opcional)</label>
                    <input
                      className="form-control"
                      value={qtyEntryNote}
                      onChange={(e) => setQtyEntryNote(e.target.value)}
                      placeholder="Ej. pedí 100 y llegaron hoy"
                      disabled={busy}
                    />
                  </div>
                </>
              )}
              {qtyError && <div className="alert alert-danger py-2 mt-3 mb-0">{qtyError}</div>}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => setQtyUnit(null)}>
                Cancelar
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy}
              >
                Guardar
              </button>
            </div>
            </form>
          </div>
        </div>
      </div>
    )}
    {actionUnit && (
      <div
        className="modal show d-block fade"
        tabIndex="-1"
        style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1060 }}
        onClick={() => !busy && setActionUnit(null)}
      >
        <div
          className="modal-dialog modal-dialog-centered"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modal-content rounded shadow-lg">
            <div className="modal-header">
              <h5 className="modal-title mb-0">
                {actionUnit.kind === "retire" ? "Retirar" : "Devolver"} {actionUnit.unit.code}
                {actionUnit.unit.name ? ` ${actionUnit.unit.name}` : ""}
              </h5>
              <button
                type="button"
                className="btn-close"
                aria-label="Cerrar"
                disabled={busy}
                onClick={() => setActionUnit(null)}
              ></button>
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (busy) return;
                if (actionUnit.kind === "retire") handleRetiro();
                else handleReturn();
              }}
            >
            <div className="modal-body">
              {actionUnit.kind === "retire" ? (
                <>
                  {repairable && (
                    <div className="form-check mb-3">
                      <input
                        id="piece-retire-repair"
                        type="checkbox"
                        className="form-check-input"
                        checked={retireRepair}
                        onChange={(e) => setRetireRepair(e.target.checked)}
                      />
                      <label className="form-check-label" htmlFor="piece-retire-repair">
                        Llevar a reparar
                      </label>
                      <div className="form-text">No es una obra. La pieza queda fuera de servicio.</div>
                    </div>
                  )}
                  {!retireRepair && consumable && (
                    <div className="mb-3">
                      <div className="form-check">
                        <input
                          id="piece-retire-obra"
                          type="radio"
                          className="form-check-input"
                          name="piece-retire-where"
                          checked={!retireInShed && !retireDiscard}
                          onChange={() => {
                            setRetireInShed(false);
                            setRetireDiscard(false);
                          }}
                        />
                        <label className="form-check-label" htmlFor="piece-retire-obra">A una obra</label>
                      </div>
                      <div className="form-check">
                        <input
                          id="piece-retire-shed"
                          type="radio"
                          className="form-check-input"
                          name="piece-retire-where"
                          checked={retireInShed}
                          onChange={() => {
                            setRetireInShed(true);
                            setRetireDiscard(false);
                          }}
                        />
                        <label className="form-check-label" htmlFor="piece-retire-shed">Se usó en el galpón</label>
                      </div>
                      <div className="form-check">
                        <input
                          id="piece-retire-discard"
                          type="radio"
                          className="form-check-input"
                          name="piece-retire-where"
                          checked={retireDiscard}
                          onChange={() => {
                            setRetireInShed(false);
                            setRetireDiscard(true);
                          }}
                        />
                        <label className="form-check-label" htmlFor="piece-retire-discard">Se tira</label>
                      </div>
                    </div>
                  )}
                  {!retireRepair && !retireUsedInShed && !throwingAway && (
                    <div className="mb-3">
                      <label className="form-label">Obra de destino</label>
                      <ObraPicker obras={obras} value={popupPlace} onChange={setPopupPlace} />
                    </div>
                  )}
                </>
              ) : returnFromRepair ? (
                <>
                  <p className="mb-3">Vuelve de reparación al depósito.</p>
                  <div className="mb-2">¿Se arregló?</div>
                  <div className="form-check">
                    <input
                      id="repair-fixed-yes"
                      type="radio"
                      className="form-check-input"
                      name="repair-fixed"
                      checked={repairFixed === "yes"}
                      onChange={() => setRepairFixed("yes")}
                    />
                    <label className="form-check-label" htmlFor="repair-fixed-yes">Sí</label>
                  </div>
                  <div className="form-check mb-3">
                    <input
                      id="repair-fixed-no"
                      type="radio"
                      className="form-check-input"
                      name="repair-fixed"
                      checked={repairFixed === "no"}
                      onChange={() => setRepairFixed("no")}
                    />
                    <label className="form-check-label" htmlFor="repair-fixed-no">No</label>
                  </div>
                  {repairFixed === "yes" && (
                    <div className="mb-3">
                      <label className="form-label" htmlFor="repair-fix">Qué le hicieron</label>
                      <textarea
                        id="repair-fix"
                        className="form-control"
                        rows="2"
                        value={repairFix}
                        onChange={(e) => setRepairFix(e.target.value)}
                      />
                    </div>
                  )}
                  {repairFixed === "no" && (
                    <>
                      <div className="mb-3">
                        <label className="form-label" htmlFor="repair-damage">Cuál es el error</label>
                        <textarea
                          id="repair-damage"
                          className="form-control"
                          rows="2"
                          value={repairDamage}
                          onChange={(e) => setRepairDamage(e.target.value)}
                        />
                      </div>
                      <div className="form-check">
                        <input
                          id="repair-can"
                          type="radio"
                          className="form-check-input"
                          name="repair-outcome"
                          checked={repairOutcome === "depot"}
                          onChange={() => setRepairOutcome("depot")}
                        />
                        <label className="form-check-label" htmlFor="repair-can">Se puede reparar</label>
                      </div>
                      <div className="form-check mb-3">
                        <input
                          id="repair-throw"
                          type="radio"
                          className="form-check-input"
                          name="repair-outcome"
                          checked={repairOutcome === "discard"}
                          onChange={() => setRepairOutcome("discard")}
                        />
                        <label className="form-check-label" htmlFor="repair-throw">Se tira</label>
                      </div>
                      {repairOutcome === "depot" && (
                        <div className="form-text mb-3">Vuelve al depósito y queda marcada rota.</div>
                      )}
                      {repairOutcome === "discard" && (
                        <div className="mb-3">
                          <div className="form-text mb-2">Se tira el código entero. No vuelve al depósito.</div>
                          <label className="form-label">Quién autoriza</label>
                          <PersonPicker value={repairAuthorized} onChange={setRepairAuthorized} disabled={busy} />
                        </div>
                      )}
                    </>
                  )}
                </>
              ) : (
                <div className="mb-3">
                  <label className="form-label">Obra desde la que vuelve</label>
                  <input
                    className="form-control"
                    value={popupPlace}
                    onChange={(e) => setPopupPlace(e.target.value)}
                  />
                </div>
              )}
              {innerQuantity && actionUnit.kind === "retire" && (actionUnit.unit.available ?? actionUnit.unit.quantity ?? 0) > 1 && (
                <div className="mb-3">
                  <div className="form-check">
                    <input
                      id="piece-retire-parcial"
                      type="radio"
                      className="form-check-input"
                      name="piece-retire-scope"
                      checked={retireScope === "parcial"}
                      onChange={() => setRetireScope("parcial")}
                    />
                    <label className="form-check-label" htmlFor="piece-retire-parcial">Parcial</label>
                  </div>
                  <div className="form-check mb-2">
                    <input
                      id="piece-retire-total"
                      type="radio"
                      className="form-check-input"
                      name="piece-retire-scope"
                      checked={retireScope === "total"}
                      onChange={() => setRetireScope("total")}
                    />
                    <label className="form-check-label" htmlFor="piece-retire-total">Total</label>
                  </div>
                  {retireScope === "parcial" ? (
                    <NumberInput
                      min="1"
                      className="form-control"
                      value={popupAmount}
                      onChange={(e) => setPopupAmount(e.target.value)}
                    />
                  ) : (
                    <div className="form-text">Se retiran los {actionUnit.unit.available ?? actionUnit.unit.quantity ?? 0}{measureMark(measureUnit)} disponibles de este código.</div>
                  )}
                  {retireScope === "parcial" && (
                    <div className="form-text">
                      En este código quedan {actionUnit.unit.available ?? actionUnit.unit.quantity ?? 0}{measureMark(measureUnit)} disponibles
                      {Number(actionUnit.unit.reserved || 0) > 0 ? ` (${actionUnit.unit.reserved} preparados)` : ""}.
                    </div>
                  )}
                </div>
              )}
              {innerQuantity && actionUnit.kind === "return" && !(returnFromRepair && repairFixed === "no" && repairOutcome === "discard") && (
                <div className="mb-3">
                  <label className="form-label">{isMetro(measureUnit) ? "Cuántos metros" : "Cuántos"}</label>
                  <NumberInput
                    min="1"
                    className="form-control"
                    value={popupAmount}
                    onChange={(e) => setPopupAmount(e.target.value)}
                  />
                  <div className="form-text">
                    {returnFromRepair ? "En reparación" : "En obra"} hay{" "}
                    {returnFromRepair
                      ? repairAmountOf(actionUnit.unit)
                      : (actionUnit.unit.out_quantity || 0) - repairAmountOf(actionUnit.unit)}
                    .
                  </div>
                </div>
              )}
              <div className="mb-3">
                <label className="form-label">
                  {actionUnit.kind !== "retire"
                    ? "Quién lo devuelve"
                    : throwingAway
                      ? "Quién lo tira"
                      : retireUsedInShed
                        ? "Quién lo usó"
                        : "Quién lo retira"}
                </label>
                <PersonPicker value={popupPerson} onChange={setPopupPerson} disabled={busy} />
              </div>
              {(actionUnit.kind === "retire" || actionUnit.kind === "return") && (
                <div className="mb-3">
                  <label className="form-label">Día</label>
                  <input
                    type="date"
                    className="form-control"
                    value={popupOccurredAt || todayKey()}
                    max={todayKey()}
                    disabled={busy}
                    onChange={(e) => setPopupOccurredAt(e.target.value || todayKey())}
                  />
                  <div className="form-text">
                    {actionUnit.kind === "return"
                      ? "Por defecto es hoy. Si la devolución fue ayer, cambiá el día."
                      : "Por defecto es hoy. Si el retiro fue ayer, cambiá el día."}
                  </div>
                </div>
              )}
              <div className="mb-3">
                <label className="form-label">{throwingAway ? "Por qué se tira" : retireUsedInShed ? "Para qué" : "Nota"}</label>
                <textarea
                  className="form-control"
                  rows="2"
                  placeholder={throwingAway ? "Obligatorio" : retireUsedInShed ? "Opcional, por ejemplo: cortar caños" : "Opcional"}
                  value={popupNote}
                  onChange={(e) => setPopupNote(e.target.value)}
                />
              </div>
              {popupError && <div className="alert alert-danger py-2">{popupError}</div>}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-outline-secondary"
                disabled={busy}
                onClick={() => setActionUnit(null)}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className={`btn ${actionUnit.kind === "retire" || (returnFromRepair && repairOutcome === "discard" && repairFixed === "no") ? "btn-danger" : "btn-success"}`}
                disabled={busy}
              >
                {actionUnit.kind === "retire"
                  ? retireRepair
                    ? "Llevar a reparar"
                    : throwingAway
                      ? "Tirar"
                      : retireUsedInShed
                        ? "Marcar usado"
                        : consumable
                          ? "Retirar y marcar usada"
                          : "Retirar"
                  : returnFromRepair
                    ? repairOutcome === "discard"
                      ? "Tirar"
                      : "Volver al depósito"
                    : "Devolver"}
              </button>
            </div>
            </form>
          </div>
        </div>
      </div>
    )}
    {historyUnit && (
      <div
        className="modal show d-block fade"
        tabIndex="-1"
        style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1060 }}
        onClick={() => setHistoryUnit(null)}
      >
        <div
          className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modal-content rounded shadow-lg">
            <div className="modal-header">
              <h5 className="modal-title mb-0">
                Historial: {historyUnit.code}
                {historyUnit.name ? ` ${historyUnit.name}` : ""}
              </h5>
              <button
                type="button"
                className="btn-close"
                aria-label="Cerrar"
                onClick={() => setHistoryUnit(null)}
              ></button>
            </div>
            <div className="modal-body">
              {historyRows.length === 0 ? (
                <div className="text-secondary">No hay movimientos registrados</div>
              ) : (
                <div className="table-responsive">
                  <table className="table table-hover table-bordered mb-0">
                    <thead className="table-primary text-center">
                      <tr>
                        <th>Fecha</th>
                        <th>Acción</th>
                        <th>Lugar</th>
                        <th>Persona</th>
                        <th>Nota</th>
                        {innerQuantity && <th>Cantidad</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {historyRows.map((row, index) => (
                        <tr key={`${historyUnit.id}-hist-${index}`}>
                          <td>
                            {row.date
                              ? new Date(row.date).toLocaleString("es-ES", {
                                  year: "numeric",
                                  month: "short",
                                  day: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })
                              : "—"}
                          </td>
                          <td className="text-center">
                            {ACTION_LABEL[row.action] || row.action || "—"}
                          </td>
                          <td>{row.place || "—"}</td>
                          <td>{row.person || "—"}</td>
                          <td>{row.note || "—"}</td>
                          {innerQuantity && <td className="text-center">{row.amount ?? "—"}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-primary" onClick={() => setHistoryUnit(null)}>
                Cerrar
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
    <NoVolvioModal
      itemId={item.id}
      itemName={item.name || ""}
      unplaced={missingAmount}
      isOpen={showUnplaced}
      onClose={() => setShowUnplaced(false)}
      onSuccess={async () => {
        await reload();
        onChanged?.();
      }}
      onFinished={(result) => {
        if (result?.type === "success") setFeedback(result);
      }}
    />
    {noVolvioUnit && (
      <NoVolvioModal
        itemId={item.id}
        itemName={item.name || ""}
        code={noVolvioUnit.code}
        places={noVolvioUnit.places}
        isOpen
        onClose={() => setNoVolvioUnit(null)}
        onSuccess={async () => {
          await reload();
          onChanged?.();
        }}
        onFinished={(result) => {
          if (result?.type === "success") setFeedback(result);
        }}
      />
    )}
    {transferUnit && (
      <TrasladoModal
        itemId={item.id}
        code={transferUnit.code}
        places={transferUnit.places}
        defaultFromPlace={transferUnit.fromPlace}
        isOpen
        onClose={() => setTransferUnit(null)}
        onSuccess={async () => {
          await reload();
          onChanged?.();
        }}
        onFinished={(result) => {
          if (result?.type === "success") setFeedback(result);
        }}
      />
    )}
    {stockModalOpen && item?.id && (
      <UpdateItemModal
        isOpen={stockModalOpen}
        mode="update"
        itemId={item.id}
        onClose={() => setStockModalOpen(false)}
        refreshItems={async () => {
          await reload();
          onChanged?.();
        }}
      />
    )}
    <FeedbackModal
      open={Boolean(feedback)}
      type={feedback?.type}
      message={feedback?.message}
      onClose={() => setFeedback(null)}
    />
    </>
  );
};

export default ItemDetailModal;
