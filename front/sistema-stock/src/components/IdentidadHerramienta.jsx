function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function pideFicha(source) {
  if (!source) return false;
  const row = typeof source === "string" ? { name: source } : source;
  if (row.is_consumable) return false;
  if (row.inner_quantity) return false;
  const text = normalize(`${row.name || ""} ${row.label || ""} ${row.category || ""}`);
  if (row.is_repairable) return true;
  if (/(herramienta|maquina|vehiculo|camion|transporte)/.test(text)) return true;
  return /(^| )auto( |$)/.test(text);
}

export function extrasLimpios(extras) {
  return (extras || [])
    .map((row) => ({
      etiqueta: String(row?.etiqueta || "").trim(),
      valor: String(row?.valor || "").trim(),
    }))
    .filter((row) => row.etiqueta && row.valor);
}

export function identidadCompleta(row) {
  return Boolean(String(row?.name || "").trim() && String(row?.marca || "").trim() && String(row?.codigo || "").trim());
}

export function identidadPayload(row) {
  return {
    marca: String(row?.marca || "").trim(),
    codigo_fabricante: String(row?.codigo || "").trim(),
    extras: extrasLimpios(row?.extras),
  };
}

export default function IdentidadHerramienta({ name, marca, codigo, extras, onChange, nameId }) {
  const rows = extras || [];
  const patch = (next) => onChange(next);

  return (
    <div className="d-flex flex-column gap-2">
      <div>
        <label className="form-label mb-1" htmlFor={nameId}>Nombre con el que lo vamos a reconocer</label>
        <input
          id={nameId}
          className="form-control"
          value={name || ""}
          placeholder="Amoladora chica del fondo"
          onChange={(event) => patch({ name: event.target.value })}
        />
      </div>
      <div className="row g-2">
        <div className="col-6">
          <label className="form-label mb-1">Marca</label>
          <input
            className="form-control"
            value={marca || ""}
            placeholder="Makita"
            onChange={(event) => patch({ marca: event.target.value })}
          />
        </div>
        <div className="col-6">
          <label className="form-label mb-1">Código</label>
          <input
            className="form-control"
            value={codigo || ""}
            placeholder="GA5021C"
            onChange={(event) => patch({ codigo: event.target.value })}
          />
        </div>
      </div>
      <div className="form-text">La marca y el código son los de la ficha del fabricante.</div>
      {rows.map((row, index) => (
        <div className="row g-2" key={index}>
          <div className="col-5">
            <input
              className="form-control form-control-sm"
              placeholder="Dato, por ejemplo Tensión"
              value={row.etiqueta || ""}
              onChange={(event) => patch({
                extras: rows.map((item, itemIndex) => (
                  itemIndex === index ? { ...item, etiqueta: event.target.value } : item
                )),
              })}
            />
          </div>
          <div className="col-5">
            <input
              className="form-control form-control-sm"
              placeholder="Valor"
              value={row.valor || ""}
              onChange={(event) => patch({
                extras: rows.map((item, itemIndex) => (
                  itemIndex === index ? { ...item, valor: event.target.value } : item
                )),
              })}
            />
          </div>
          <div className="col-2">
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm w-100"
              onClick={() => patch({ extras: rows.filter((_, itemIndex) => itemIndex !== index) })}
            >
              Quitar
            </button>
          </div>
        </div>
      ))}
      <div>
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm"
          onClick={() => patch({ extras: [...rows, { etiqueta: "", valor: "" }] })}
        >
          Agregar otro dato
        </button>
      </div>
    </div>
  );
}
