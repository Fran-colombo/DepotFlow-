import { useEffect, useMemo, useRef, useState } from "react";

const PlatePicker = ({
  autos,
  value,
  onChange,
  disabled = false,
  allowEmpty = false,
  placeholder = "Elegir patente",
  multiple = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef(null);
  const cars = (autos || []).filter((row) => row.kind === "auto");
  const selectedIds = multiple ? (Array.isArray(value) ? value : []) : [];
  const selected = multiple ? null : cars.find((row) => row.id === value);
  const selectedCars = multiple ? cars.filter((row) => selectedIds.includes(row.id)) : [];

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return cars;
    return cars.filter((row) => {
      const plate = (row.plate || "").toLowerCase();
      const name = (row.name || "").toLowerCase();
      return plate.includes(term) || name.includes(term);
    });
  }, [cars, query]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (row) => {
    if (!multiple) {
      onChange(row.id);
      setQuery("");
      setOpen(false);
      return;
    }
    if (selectedIds.includes(row.id)) {
      onChange(selectedIds.filter((item) => item !== row.id));
    } else {
      onChange([...selectedIds, row.id]);
    }
  };

  const chooseEmpty = () => {
    onChange(multiple ? [] : "");
    setQuery("");
    if (!multiple) setOpen(false);
  };

  const plates = selectedCars.map((row) => row.plate || row.name).filter(Boolean);
  const label = multiple
    ? (!selectedCars.length
      ? placeholder
      : plates.length <= 2
        ? plates.join(", ")
        : `${plates.slice(0, 2).join(", ")} +${plates.length - 2}`)
    : selected
      ? `${selected.plate || "Sin patente"}${selected.name ? ` · ${selected.name}` : ""}`
      : placeholder;
  const isSelected = multiple ? selectedCars.length > 0 : Boolean(selected);

  return (
    <div className="obra-picker" ref={rootRef}>
      <button
        type="button"
        className={`obra-picker-toggle${isSelected ? " is-selected" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="obra-picker-toggle-label">{label}</span>
        <span className="obra-picker-caret" aria-hidden="true" />
      </button>
      {open && (
        <div className="obra-picker-panel">
          <input
            className="form-control"
            placeholder="Buscar patente"
            value={query}
            autoFocus
            aria-label="Buscar patente"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          />
          <div className="obra-picker-list" role="listbox" aria-label="Patente" aria-multiselectable={multiple}>
            {allowEmpty && (
              <button
                type="button"
                role="option"
                aria-selected={multiple ? selectedCars.length === 0 : !selected}
                className={`obra-picker-option${(multiple ? selectedCars.length === 0 : !selected) ? " is-selected" : ""}`}
                onClick={chooseEmpty}
              >
                <span className="obra-picker-name">{multiple ? "Ninguno" : placeholder}</span>
              </button>
            )}
            {filtered.length === 0 ? (
              <div className="obra-picker-empty">No hay autos con esa patente</div>
            ) : (
              filtered.map((row) => {
                const active = multiple ? selectedIds.includes(row.id) : value === row.id;
                return (
                  <button
                    key={row.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`obra-picker-option${active ? " is-selected" : ""}`}
                    onClick={() => choose(row)}
                  >
                    {multiple && <span className="obra-picker-check" aria-hidden="true">{active ? "✓" : ""}</span>}
                    <span className="obra-picker-name">{row.plate || "Sin patente"}</span>
                    <span className="obra-picker-tag">{row.name || ""}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default PlatePicker;
