import { useEffect, useMemo, useState } from "react";
import { getItemById, getItemUnits } from "../api/items";
import NumberInput from "./NumberInput";

const parseUnits = (res) => {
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
    trackUnits: Boolean(res?.track_units),
  };
};

const unitLine = (itemId, unit, innerQuantity, itemName) => ({
  itemId,
  quantity: innerQuantity ? Math.max(1, Number(unit.quantity || 1)) : 1,
  code: unit.code || "",
  unitId: unit.id,
  label: unit.name || unit.code || itemName,
});

const PreparadoItemPicker = ({
  itemId,
  itemLabel = "",
  depotAmount = null,
  alreadyReserved = 0,
  takenUnitIds = new Set(),
  takenCodes = new Set(),
  preselectUnitId = null,
  preselectCode = "",
  onCancel,
  onConfirm,
  askConfirm,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [itemName, setItemName] = useState(itemLabel);
  const [stock, setStock] = useState(Number(depotAmount) || 0);
  const [trackUnits, setTrackUnits] = useState(false);
  const [innerQuantity, setInnerQuantity] = useState(false);
  const [units, setUnits] = useState([]);
  const [qty, setQty] = useState(1);
  const [pieceQuery, setPieceQuery] = useState("");
  const [picked, setPicked] = useState({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const [item, unitsRes] = await Promise.all([
          getItemById(itemId).catch(() => null),
          getItemUnits(itemId, "en_stock").catch(() => ({ units: [] })),
        ]);
        if (cancelled) return;
        const fromList = Number(depotAmount);
        const fromDetail = Number(item?.actualAmount);
        const depot = Number.isFinite(fromDetail) && fromDetail > 0
          ? fromDetail
          : (Number.isFinite(fromList) ? fromList : 0);
        setItemName(item?.name || itemLabel || `Producto ${itemId}`);
        setStock(Math.max(0, depot));
        const parsed = parseUnits(unitsRes);
        const tracks = item?.track_units != null ? Boolean(item.track_units) : parsed.trackUnits;
        const inner = item?.inner_quantity != null ? Boolean(item.inner_quantity) : parsed.innerQuantity;
        setTrackUnits(tracks);
        setInnerQuantity(inner);
        const available = parsed.units.filter((unit) => {
          if (unit.status && unit.status !== "en_stock") return false;
          if (inner && Number(unit.quantity || 0) <= 0) return false;
          if (unit.id != null && takenUnitIds.has(unit.id)) return false;
          if (unit.code && takenCodes.has(String(unit.code))) return false;
          return true;
        });
        setUnits(available);
        const room = Math.max(0, depot - Number(alreadyReserved || 0));
        setQty(room > 0 ? 1 : 0);
        const wantId = preselectUnitId != null ? Number(preselectUnitId) : null;
        const wantCode = (preselectCode || "").trim();
        const pre = available.find((unit) =>
          (wantId != null && Number(unit.id) === wantId)
          || (wantCode && String(unit.code || "") === wantCode)
        );
        setPicked(pre ? { [pre.id]: true } : {});
        if ((wantId != null || wantCode) && !pre) {
          setError("Esa pieza ya no está disponible en depósito.");
        }
      } catch (err) {
        if (!cancelled) setError(err.message || "No se pudo cargar");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [itemId, itemLabel, depotAmount, alreadyReserved, takenUnitIds, takenCodes, preselectUnitId, preselectCode]);

  const maxQty = Math.max(0, stock - Number(alreadyReserved || 0));
  const pickedUnits = useMemo(() => units.filter((unit) => picked[unit.id]), [units, picked]);
  const filtered = useMemo(() => {
    const q = pieceQuery.trim().toLowerCase();
    if (!q) return units;
    return units.filter((unit) => {
      const blob = `${unit.code || ""} ${unit.name || ""} ${unit.description || ""}`.toLowerCase();
      return blob.includes(q);
    });
  }, [units, pieceQuery]);

  const togglePiece = (unit) => {
    setPicked((current) => {
      const next = { ...current };
      if (next[unit.id]) delete next[unit.id];
      else next[unit.id] = true;
      setError("");
      return next;
    });
  };

  const submitQuantity = async () => {
    const total = Math.max(0, Number(qty) || 0);
    if (total < 1) {
      setError("Poné cuántos te llevás");
      return;
    }
    if (total > maxQty) {
      setError(`Hay ${maxQty} disponibles.`);
      return;
    }
    const ok = askConfirm
      ? await askConfirm({
          title: "Agregar al carrito",
          message: `Te llevás ${total} × ${itemName}.`,
          confirmLabel: `Agregar ${total}`,
        })
      : true;
    if (!ok) return;
    onConfirm?.([{
      itemId,
      quantity: total,
      code: "",
      unitId: null,
      label: itemName,
    }]);
  };

  const submitCoded = async () => {
    const pieces = pickedUnits;
    if (!pieces.length) {
      setError(innerQuantity ? "Tildá al menos un código." : "Tildá al menos una pieza.");
      return;
    }
    const lines = pieces.map((unit) => unitLine(itemId, unit, innerQuantity, itemName));
    const total = lines.reduce((sum, line) => sum + Number(line.quantity || 1), 0);
    const pieceNote = pieces
      .map((unit) => {
        const inside = innerQuantity ? ` · ${Math.max(1, Number(unit.quantity || 1))} adentro` : "";
        return `• ${unit.name || unit.code} (${unit.code})${inside}`;
      })
      .join("\n");
    const ok = askConfirm
      ? await askConfirm({
          title: "Agregar al carrito",
          message: innerQuantity
            ? `Te llevás ${pieces.length} código(s) de ${itemName} (${total} en total).\n${pieceNote}`
            : `Te llevás ${pieces.length} × ${itemName}.\n${pieceNote}`,
          confirmLabel: `Agregar ${pieces.length}`,
        })
      : true;
    if (!ok) return;
    onConfirm?.(lines);
  };

  const addCount = trackUnits ? pickedUnits.length : Math.max(0, Number(qty) || 0);
  const canAdd = loading
    ? false
    : trackUnits
      ? units.length > 0
      : maxQty >= 1;

  return (
    <div className="border rounded p-3 mb-3">
      <div className="fw-semibold mb-1">{itemName}</div>
      {error && <div className="alert alert-warning py-2">{error}</div>}
      {loading ? (
        <div className="text-secondary">Cargando…</div>
      ) : trackUnits ? (
        <>
          <p className="small text-secondary mb-2">
            {innerQuantity
              ? "Tildá los códigos que se llevan. Cada uno tiene una cantidad adentro."
              : "Tildá las piezas que se llevan. El número es cuántas marques."}
            {" "}Hay <strong>{units.length}</strong> {innerQuantity ? "código(s)" : "pieza(s)"} en depósito.
          </p>
          {units.length === 0 ? (
            <div className="app-muted small">No hay {innerQuantity ? "códigos" : "piezas"} disponibles en depósito.</div>
          ) : (
            <>
              <input
                className="form-control form-control-sm mb-2"
                placeholder="Buscar por nombre o código"
                value={pieceQuery}
                onChange={(e) => setPieceQuery(e.target.value)}
              />
              <div className="vstack gap-1" style={{ maxHeight: 220, overflow: "auto" }}>
                {filtered.map((unit) => (
                  <label key={unit.id} className="d-flex align-items-center gap-2 small mb-0">
                    <input
                      type="checkbox"
                      checked={Boolean(picked[unit.id])}
                      onChange={() => togglePiece(unit)}
                    />
                    <span>
                      {unit.name || unit.code}
                      {unit.code ? ` (${unit.code})` : ""}
                      {innerQuantity ? ` · ${Math.max(0, Number(unit.quantity || 0))} adentro` : ""}
                    </span>
                  </label>
                ))}
                {filtered.length === 0 && <div className="app-muted small">No hay piezas con eso.</div>}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <label className="form-label">¿Cuántos te llevás?</label>
          <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
            <div style={{ maxWidth: 120 }}>
              <NumberInput
                className="form-control"
                min="1"
                max={Math.max(maxQty, 1)}
                value={qty}
                onChange={(e) => {
                  const next = e.target.value;
                  setQty(next);
                  if (Number(next) > maxQty) setError(`Hay ${maxQty} disponibles.`);
                  else setError("");
                }}
              />
            </div>
            <span className="small text-secondary">Hay <strong>{stock}</strong> en depósito.</span>
          </div>
          {Number(alreadyReserved) > 0 && (
            <div className="form-text">Ya hay {alreadyReserved} en otros carritos. Podés sumar hasta {maxQty}.</div>
          )}
        </>
      )}
      <div className="d-flex flex-wrap gap-2 mt-3">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={!canAdd || (trackUnits ? addCount < 1 : maxQty < 1)}
          onClick={trackUnits ? submitCoded : submitQuantity}
        >
          Agregar {addCount}
        </button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
};

export default PreparadoItemPicker;
