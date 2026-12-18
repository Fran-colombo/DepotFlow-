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

export function identityStatusOf(row) {
  const status = String(row?.identity_status || "").trim().toLowerCase();
  if (status === "sin_identificar") return "sin_identificar";
  return "identificada";
}

function hasClues(extras) {
  return extrasLimpios(extras).some((row) => {
    const key = normalize(row.etiqueta);
    return (key === "tipo_aparente" || key === "medidas" || key === "pistas") && row.valor;
  });
}

export function identidadCompleta(row) {
  if (!String(row?.name || "").trim()) return false;
  if (identityStatusOf(row) === "sin_identificar") {
    return hasClues(row?.extras);
  }
  return true;
}

export function identidadFaltaMensaje(row) {
  if (!String(row?.name || "").trim()) {
    return "El nombre de la pieza es obligatorio";
  }
  if (identityStatusOf(row) === "sin_identificar" && !hasClues(row?.extras)) {
    return "Si la etiqueta no se lee, anotá al menos el tipo aparente, las medidas o una pista";
  }
  return "";
}

export function identidadPayload(row) {
  return {
    marca: String(row?.marca || "").trim(),
    codigo_fabricante: String(row?.codigo || "").trim(),
    identity_status: identityStatusOf(row),
    extras: extrasLimpios(row?.extras),
  };
}

function clueValue(extras, etiqueta) {
  const key = normalize(etiqueta);
  const found = (extras || []).find((row) => normalize(row?.etiqueta) === key);
  return found?.valor || "";
}

function setClue(extras, etiqueta, valor) {
  const key = normalize(etiqueta);
  const rows = [...(extras || [])];
  const index = rows.findIndex((row) => normalize(row?.etiqueta) === key);
  if (!String(valor || "").trim()) {
    return index >= 0 ? rows.filter((_, itemIndex) => itemIndex !== index) : rows;
  }
  if (index >= 0) {
    return rows.map((row, itemIndex) => (itemIndex === index ? { etiqueta, valor } : row));
  }
  return [...rows, { etiqueta, valor }];
}

export default function IdentidadHerramienta({ name, marca, codigo, extras, identity_status, onChange, nameId }) {
  const rows = extras || [];
  const status = identityStatusOf({ identity_status });
  const unknown = status === "sin_identificar";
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
      <div className="form-check">
        <input
          className="form-check-input"
          type="checkbox"
          id={`${nameId || "identidad"}-unknown`}
          checked={unknown}
          onChange={(event) => patch({
            identity_status: event.target.checked ? "sin_identificar" : "identificada",
          })}
        />
        <label className="form-check-label" htmlFor={`${nameId || "identidad"}-unknown`}>
          Sin identificar (etiqueta ilegible)
        </label>
      </div>
      {unknown ? (
        <>
          <div className="form-text">
            Anotá pistas para poder averiguarlo después: tipo, medidas, switch, color. Después podés usar “Sugerir identidad”.
          </div>
          <div>
            <label className="form-label mb-1">Tipo aparente</label>
            <input
              className="form-control"
              value={clueValue(rows, "tipo_aparente")}
              placeholder="Amoladora, rotomartillo, taladro…"
              onChange={(event) => patch({ extras: setClue(rows, "tipo_aparente", event.target.value) })}
            />
          </div>
          <div>
            <label className="form-label mb-1">Medidas</label>
            <input
              className="form-control"
              value={clueValue(rows, "medidas")}
              placeholder="Disco 115 mm, 800 W…"
              onChange={(event) => patch({ extras: setClue(rows, "medidas", event.target.value) })}
            />
          </div>
          <div>
            <label className="form-label mb-1">Pistas</label>
            <textarea
              className="form-control"
              rows="2"
              value={clueValue(rows, "pistas")}
              placeholder="Switch rojo arriba, carcasa verde, etiqueta borrada…"
              onChange={(event) => patch({ extras: setClue(rows, "pistas", event.target.value) })}
            />
          </div>
          <div className="small text-secondary">
            Checklist: medir disco/potencia, foto de switch y cabezal, buscar código en inducido o campo al abrir.
          </div>
          <div className="row g-2">
            <div className="col-6">
              <label className="form-label mb-1">Marca sospechada (opcional)</label>
              <input
                className="form-control"
                value={marca || ""}
                placeholder="Bosch / Skil…"
                onChange={(event) => patch({ marca: event.target.value })}
              />
            </div>
            <div className="col-6">
              <label className="form-label mb-1">Código sospechado (opcional)</label>
              <input
                className="form-control"
                value={codigo || ""}
                placeholder="Si aparece algo parcial"
                onChange={(event) => patch({ codigo: event.target.value })}
              />
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="row g-2">
            <div className="col-6">
              <label className="form-label mb-1">Marca (opcional)</label>
              <input
                className="form-control"
                value={marca || ""}
                placeholder="Makita"
                onChange={(event) => patch({ marca: event.target.value })}
              />
            </div>
            <div className="col-6">
              <label className="form-label mb-1">Código (opcional)</label>
              <input
                className="form-control"
                value={codigo || ""}
                placeholder="GA5021C"
                onChange={(event) => patch({ codigo: event.target.value })}
              />
            </div>
          </div>
          <div className="form-text">
            Marca y código del fabricante, si los tenés. No son obligatorios para cargar la pieza.
          </div>
        </>
      )}
      {rows.filter((row) => !["tipo_aparente", "medidas", "pistas"].includes(normalize(row.etiqueta))).map((row, index) => {
        const realIndex = rows.indexOf(row);
        return (
          <div className="row g-2" key={`extra-${realIndex}`}>
            <div className="col-5">
              <input
                className="form-control form-control-sm"
                placeholder="Dato, por ejemplo Tensión"
                value={row.etiqueta || ""}
                onChange={(event) => patch({
                  extras: rows.map((item, itemIndex) => (
                    itemIndex === realIndex ? { ...item, etiqueta: event.target.value } : item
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
                    itemIndex === realIndex ? { ...item, valor: event.target.value } : item
                  )),
                })}
              />
            </div>
            <div className="col-2">
              <button
                type="button"
                className="btn btn-outline-secondary btn-sm w-100"
                onClick={() => patch({ extras: rows.filter((_, itemIndex) => itemIndex !== realIndex) })}
              >
                Quitar
              </button>
            </div>
          </div>
        );
      })}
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
