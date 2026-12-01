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
    trackUnits: res?.track_units !== false,
  };
};

const PreparadoItemPicker = ({
  itemId,
  itemLabel = "",
  takenUnitIds = new Set(),
  takenCodes = new Set(),
  reservedQtyForItem = 0,
  onCancel,
  onConfirm,
  askConfirm,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [itemName, setItemName] = useState(itemLabel);
  const [trackUnits, setTrackUnits] = useState(true);
  const [innerQuantity, setInnerQuantity] = useState(false);
  const [depotAmount, setDepotAmount] = useState(0);
  const [units, setUnits] = useState([]);
  const [filter, setFilter] = useState("");
  const [pickQty, setPickQty] = useState(1);
  const [selected, setSelected] = useState({});
  const [qtyWithoutCode, setQtyWithoutCode] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const [item, unitsRes] = await Promise.all([
          getItemById(itemId).catch(() => null),
          getItemUnits(itemId, "en_stock"),
        ]);
        if (cancelled) return;
        const name = item?.name || itemLabel || `Ítem ${itemId}`;
        setItemName(name);
        setDepotAmount(Number(item?.actualAmount || 0));
        const parsed = parseUnits(unitsRes);
        setTrackUnits(item?.track_units != null ? Boolean(item.track_units) : parsed.trackUnits);
        setInnerQuantity(parsed.innerQuantity);
        const available = parsed.units.filter((unit) => {
          if (unit.status && unit.status !== "en_stock") return false;
          if (parsed.innerQuantity && Number(unit.quantity || 0) <= 0) return false;
          if (unit.id != null && takenUnitIds.has(unit.id)) return false;
          if (unit.code && takenCodes.has(String(unit.code))) return false;
          return true;
        });
        setUnits(available);
        const tracks = item?.track_units != null ? Boolean(item.track_units) : parsed.trackUnits;
        const preset = Math.min(1, available.length) || 0;
        setPickQty(preset || 1);
        const next = {};
        available.slice(0, preset).forEach((unit) => {
          next[unit.id] = true;
        });
        setSelected(next);
        const codedFree = available.length;
        const maxUncoded = Math.max(0, Number(item?.actualAmount || 0) - reservedQtyForItem - codedFree);
        setQtyWithoutCode(tracks ? 0 : Math.min(1, maxUncoded || 1));
      } catch (err) {
        if (!cancelled) setError(err.message || "No se pudo cargar el producto");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [itemId, itemLabel, takenUnitIds, takenCodes]);

  const filteredUnits = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return units;
    return units.filter((unit) => {
      const code = (unit.code || "").toLowerCase();
      const name = (unit.name || "").toLowerCase();
      const desc = (unit.description || "").toLowerCase();
      return code.includes(q) || name.includes(q) || desc.includes(q);
    });
  }, [units, filter]);

  const selectedUnits = useMemo(
    () => units.filter((unit) => selected[unit.id]),
    [units, selected]
  );

  const maxQtyWithoutCode = useMemo(() => {
    const codedFree = units.length;
    return Math.max(0, depotAmount - reservedQtyForItem - codedFree);
  }, [depotAmount, reservedQtyForItem, units.length]);

  const selectFirstN = (n) => {
    const next = {};
    filteredUnits.slice(0, Math.min(Math.max(0, Number(n) || 0), filteredUnits.length)).forEach((unit) => {
      next[unit.id] = true;
    });
    // keep selections outside filter
    units.forEach((unit) => {
      if (selected[unit.id] && !filteredUnits.some((row) => row.id === unit.id)) {
        next[unit.id] = true;
      }
    });
    setSelected(next);
  };

  const toggle = (unitId) => {
    setSelected((current) => {
      const next = { ...current, [unitId]: !current[unitId] };
      setPickQty(Math.max(1, Object.values(next).filter(Boolean).length || 1));
      return next;
    });
  };

  const submit = async () => {
    const codeCount = selectedUnits.length;
    const qty = Math.max(0, Number(qtyWithoutCode) || 0);
    if (!codeCount && qty < 1) {
      setError("Elegí al menos un código o una cantidad sin código");
      return;
    }
    if (codeCount && Number(pickQty) > units.length) {
      setError(`Solo hay ${units.length} código(s) libre(s) en depósito`);
      return;
    }
    if (qty > maxQtyWithoutCode) {
      setError(`Por cantidad sin código solo hay ${maxQtyWithoutCode} disponible(s)`);
      return;
    }

    const lines = selectedUnits.map((unit) => ({
      itemId,
      quantity: innerQuantity ? Math.max(1, Number(unit.quantity || 1)) : 1,
      code: unit.code || "",
      unitId: unit.id,
      label: unit.name || unit.code || itemName,
    }));
    if (qty > 0) {
      lines.push({
        itemId,
        quantity: qty,
        code: "",
        unitId: null,
        label: itemName,
      });
    }

    const summary = [
      codeCount ? `${codeCount} pieza(s) con código` : null,
      qty > 0 ? `${qty} por cantidad (sin código) de la subcategoría` : null,
    ]
      .filter(Boolean)
      .join(" + ");

    const ok = askConfirm
      ? await askConfirm({
          title: "Sumar al carrito",
          message:
            `Subcategoría: ${itemName}\n${summary} = ${codeCount + qty} unidad(es).\n` +
            (codeCount
              ? selectedUnits
                  .slice(0, 12)
                  .map((u) => `• ${u.code}${u.name ? ` · ${u.name}` : ""}`)
                  .join("\n") + (selectedUnits.length > 12 ? `\n… y ${selectedUnits.length - 12} más` : "")
              : ""),
          confirmLabel: "Sumar",
        })
      : true;
    if (!ok) return;
    onConfirm?.(lines, { itemName, codeCount, qty });
  };

  return (
    <div className="border rounded p-3 mb-3 bg-light">
      <div className="fw-semibold mb-1">Preparar — {itemName}</div>
      <p className="small text-secondary mb-2">
        Elegí <strong>piezas con código</strong> y/o una <strong>cantidad sin código</strong> de esta subcategoría.
        No se mezclan: se ven por separado en el carrito.
      </p>
      {error && <div className="alert alert-warning py-2">{error}</div>}
      {loading ? (
        <div className="text-secondary">Cargando…</div>
      ) : (
        <>
          {trackUnits && (
            <div className="mb-3">
              <div className="fw-semibold small mb-1">Piezas con código</div>
              <input
                className="form-control form-control-sm mb-2"
                placeholder="Buscar código o nombre de pieza…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {units.length === 0 ? (
                <div className="app-muted small mb-2">No hay códigos libres en depósito.</div>
              ) : (
                <>
                  <div className="mb-2" style={{ maxWidth: 180 }}>
                    <label className="form-label small mb-1">¿Cuántas con código?</label>
                    <NumberInput
                      className="form-control form-control-sm"
                      min="0"
                      max={units.length}
                      value={pickQty}
                      onChange={(e) => {
                        const value = e.target.value;
                        const n = Math.min(units.length, Math.max(0, Number(value) || 0));
                        setPickQty(value);
                        selectFirstN(n);
                        if (Number(value) > units.length) {
                          setError(`Solo hay ${units.length} código(s) libre(s). No se pueden sumar ${value} con código.`);
                        } else {
                          setError("");
                        }
                      }}
                    />
                    <div className="form-text">Códigos libres: {units.length}</div>
                  </div>
                  <div className="vstack gap-1 mb-2" style={{ maxHeight: 180, overflow: "auto" }}>
                    {filteredUnits.map((unit) => (
                      <label key={unit.id} className="d-flex align-items-center gap-2 small mb-0">
                        <input
                          type="checkbox"
                          checked={Boolean(selected[unit.id])}
                          onChange={() => toggle(unit.id)}
                        />
                        <span>
                          <strong>{unit.code}</strong>
                          {unit.name ? ` · ${unit.name}` : ""}
                        </span>
                      </label>
                    ))}
                    {filteredUnits.length === 0 && (
                      <div className="app-muted small">Ninguna pieza coincide con la búsqueda.</div>
                    )}
                  </div>
                  <div className="small text-secondary mb-2">
                    Seleccionadas con código: {selectedUnits.length}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="mb-3">
            <div className="fw-semibold small mb-1">Cantidad sin código (subcategoría)</div>
            <p className="small text-secondary mb-1">
              Reserva de la subcategoría sin elegir pieza. Depósito: {depotAmount}
              {trackUnits ? ` · códigos libres: ${units.length}` : ""}.
            </p>
            <div style={{ maxWidth: 180 }}>
              <NumberInput
                className="form-control form-control-sm"
                min="0"
                max={Math.max(maxQtyWithoutCode, 0)}
                value={qtyWithoutCode}
                onChange={(e) => setQtyWithoutCode(e.target.value)}
              />
              <div className="form-text">Máximo sin código: {maxQtyWithoutCode}</div>
            </div>
          </div>

          <div className="small mb-2">
            Total a sumar:{" "}
            <strong>
              {selectedUnits.length} con código + {Math.max(0, Number(qtyWithoutCode) || 0)} sin código ={" "}
              {selectedUnits.length + Math.max(0, Number(qtyWithoutCode) || 0)}
            </strong>
          </div>
        </>
      )}
      <div className="d-flex flex-wrap gap-2">
        <button type="button" className="btn btn-sm btn-primary" disabled={loading} onClick={submit}>
          Sumar al carrito
        </button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
};

export default PreparadoItemPicker;
