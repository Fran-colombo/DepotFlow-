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
  return { units, innerQuantity: Boolean(res?.inner_quantity) };
};

const PreparadoItemPicker = ({
  itemId,
  itemLabel = "",
  depotAmount = null,
  alreadyReserved = 0,
  takenUnitIds = new Set(),
  takenCodes = new Set(),
  onCancel,
  onConfirm,
  askConfirm,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [itemName, setItemName] = useState(itemLabel);
  const [stock, setStock] = useState(Number(depotAmount) || 0);
  const [innerQuantity, setInnerQuantity] = useState(false);
  const [units, setUnits] = useState([]);
  const [qty, setQty] = useState(1);
  const [showPieces, setShowPieces] = useState(false);
  const [pieceQuery, setPieceQuery] = useState("");
  const [picked, setPicked] = useState({});
  const [chosenName, setChosenName] = useState("");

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
        setInnerQuantity(parsed.innerQuantity);
        const available = parsed.units.filter((unit) => {
          if (unit.status && unit.status !== "en_stock") return false;
          if (parsed.innerQuantity && Number(unit.quantity || 0) <= 0) return false;
          if (unit.id != null && takenUnitIds.has(unit.id)) return false;
          if (unit.code && takenCodes.has(String(unit.code))) return false;
          return true;
        });
        setUnits(available);
        const names = [...new Set(available.map((unit) => (unit.name || "").trim()).filter(Boolean))];
        setChosenName(names.length === 1 ? names[0] : "");
        const room = Math.max(0, depot - Number(alreadyReserved || 0));
        setQty(room > 0 ? 1 : 0);
        setPicked({});
      } catch (err) {
        if (!cancelled) setError(err.message || "No se pudo cargar");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [itemId, itemLabel, depotAmount, alreadyReserved, takenUnitIds, takenCodes]);

  const maxQty = Math.max(0, stock - Number(alreadyReserved || 0));
  const pieceNames = useMemo(
    () => [...new Set(units.map((unit) => (unit.name || "").trim()).filter(Boolean))],
    [units]
  );
  const detailName = chosenName || (pieceNames.length === 1 ? pieceNames[0] : "");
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
      if (next[unit.id]) {
        delete next[unit.id];
        return next;
      }
      const count = Object.keys(next).length + 1;
      if (count > maxQty) {
        setError(`En depósito alcanzan ${maxQty}.`);
        return current;
      }
      next[unit.id] = true;
      setQty((value) => Math.max(Number(value) || 0, count));
      setError("");
      return next;
    });
  };

  const submit = async () => {
    const total = Math.max(0, Number(qty) || 0);
    const pieces = pickedUnits;
    if (total < 1) {
      setError("Poné cuántos te llevás");
      return;
    }
    if (total > maxQty) {
      setError(`Hay ${maxQty} disponibles.`);
      return;
    }
    if (pieces.length > total) {
      setError("Marcaste más piezas que la cantidad.");
      return;
    }
    if (pieceNames.length > 1 && !detailName) {
      setError("Elegí qué te llevás (por ejemplo el par de guantes).");
      return;
    }
    const what = detailName || itemName;
    const lines = pieces.map((unit) => ({
      itemId,
      quantity: innerQuantity ? Math.max(1, Number(unit.quantity || 1)) : 1,
      code: unit.code || "",
      unitId: unit.id,
      label: unit.name || detailName || unit.code || itemName,
    }));
    const rest = total - pieces.length;
    if (rest > 0) {
      lines.push({
        itemId,
        quantity: rest,
        code: "",
        unitId: null,
        label: what,
      });
    }
    const pieceNote = pieces.length
      ? `\n${pieces.map((unit) => `• ${unit.name || unit.code} (${unit.code})`).join("\n")}`
      : "";
    const ok = askConfirm
      ? await askConfirm({
          title: "Agregar al carrito",
          message: `Te llevás ${total} × ${what}.${pieceNote}`,
          confirmLabel: `Agregar ${total}`,
        })
      : true;
    if (!ok) return;
    onConfirm?.(lines);
  };

  return (
    <div className="border rounded p-3 mb-3">
      <div className="fw-semibold mb-1">{detailName || itemName}</div>
      {detailName && detailName !== itemName && (
        <div className="small text-secondary mb-2">{itemName}</div>
      )}
      {error && <div className="alert alert-warning py-2">{error}</div>}
      {loading ? (
        <div className="text-secondary">Cargando…</div>
      ) : (
        <>
          {pieceNames.length > 1 && (
            <div className="mb-3">
              <div className="form-label">¿Qué te llevás?</div>
              <div className="vstack gap-1">
                {pieceNames.map((name) => (
                  <label key={name} className="d-flex align-items-center gap-2 small mb-0">
                    <input
                      type="radio"
                      name="prep-piece-name"
                      checked={chosenName === name}
                      onChange={() => setChosenName(name)}
                    />
                    <span>{name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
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
            <div className="form-text mb-2">Ya hay {alreadyReserved} en otros carritos. Podés sumar hasta {maxQty}.</div>
          )}
          {units.length > 0 && (
            <div className="mt-2">
              <button
                type="button"
                className="btn btn-link btn-sm p-0"
                onClick={() => setShowPieces((open) => !open)}
              >
                {showPieces ? "Ocultar piezas" : "Elegir una pieza puntual"}
              </button>
              {showPieces && (
                <div className="mt-2">
                  <p className="small text-secondary mb-2">
                    Si marcás una, cuenta dentro de los {Number(qty) || 0}. El resto sale del depósito.
                  </p>
                  <input
                    className="form-control form-control-sm mb-2"
                    placeholder="Buscar por nombre o código"
                    value={pieceQuery}
                    onChange={(e) => setPieceQuery(e.target.value)}
                  />
                  <div className="vstack gap-1" style={{ maxHeight: 180, overflow: "auto" }}>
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
                        </span>
                      </label>
                    ))}
                    {filtered.length === 0 && <div className="app-muted small">No hay piezas con eso.</div>}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
      <div className="d-flex flex-wrap gap-2 mt-3">
        <button type="button" className="btn btn-sm btn-primary" disabled={loading || maxQty < 1} onClick={submit}>
          Agregar {Math.max(0, Number(qty) || 0)}
        </button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
};

export default PreparadoItemPicker;
