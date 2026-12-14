import { useEffect, useState } from "react";
import Dashboard from "./Dashboard";
import {
  buscarCatalogo,
  buscarCompatibilidades,
  compararPieza,
  createAplicacion,
  createAplicacionesBulk,
  createComponente,
  createCompatibilidad,
  createCotizacion,
  createDocumento,
  createMarca,
  createMedicion,
  createModelo,
  createTipo,
  createVariante,
  createZona,
  deleteAplicacion,
  deleteComponente,
  deleteMarca,
  deleteModelo,
  deleteVariante,
  getComponentesModelo,
  getMarcas,
  getModelo,
  getModelos,
  getParte,
  getPropuesta,
  getTipos,
  getVariante,
  importBom,
  updateCompatibilidad,
  updateVariante,
} from "../api/catalogo";
import { useConfirm } from "../components/ConfirmModal";

const SKIL_BOM_EXAMPLE = `{
  "marca": "Skil",
  "tipo": "Taladro",
  "plataforma": "60xx/64xx 550-700W",
  "potencia_plataforma": "550-700W",
  "observaciones": "Plataforma compartida SKU 50002725 / F 012 646 003",
  "variantes": [
    {"codigo_fabricante": "6055", "denominacion": "6055"},
    {"codigo_fabricante": "6060", "denominacion": "6060"},
    {"codigo_fabricante": "6062", "denominacion": "6062"},
    {"codigo_fabricante": "6070", "denominacion": "6070"},
    {"codigo_fabricante": "6400", "denominacion": "6400"},
    {"codigo_fabricante": "6402", "denominacion": "6402"},
    {"codigo_fabricante": "6455", "denominacion": "6455"},
    {"codigo_fabricante": "6460", "denominacion": "6460", "sku": "50002725"},
    {"codigo_fabricante": "6462", "denominacion": "6462"}
  ],
  "filas": [
    {
      "componente": "Inducido / Rotor (con ventilador)",
      "codigo_original": "F000.605.103",
      "funcion": "Inducido con ventilador",
      "tipo_pieza": "inducido",
      "modelos_compatibles": ["6055", "6060", "6062", "6070", "6400", "6402", "6455", "6460", "6462"]
    },
    {
      "componente": "Campo / Estator (220V)",
      "codigo_original": "F000.607.068",
      "funcion": "Estator 220V",
      "tipo_pieza": "estator",
      "modelos_compatibles": ["6055", "6060", "6062", "6070", "6400", "6402", "6455", "6460", "6462"]
    }
  ]
}`;

const ESTADOS = [
  ["pendiente", "Pendiente de verificar"],
  ["probable", "Equivalencia técnica probable"],
  ["verificada_fisicamente", "Verificada físicamente"],
  ["confirmada_proveedor", "Confirmada por proveedor"],
  ["confirmada_fabricante", "Confirmada por fabricante"],
  ["incompatible", "Incompatible"],
];

const TIPOS_PIEZA = ["inducido", "estator", "rodamiento", "interruptor", "carbon", "otro"];

const emptyVariante = {
  codigo_fabricante: "",
  denominacion: "",
  tension: "",
  frecuencia: "",
  potencia: "",
  velocidad: "",
  anio_desde: "",
  anio_hasta: "",
  anio_aproximado: false,
  observaciones: "",
};

function variantePayload(modeloId, form) {
  return {
    modelo_id: modeloId,
    codigo_fabricante: form.codigo_fabricante,
    denominacion: form.denominacion,
    tension: form.tension,
    frecuencia: form.frecuencia,
    potencia: form.potencia,
    velocidad: form.velocidad,
    anio_desde: form.anio_desde === "" ? null : Number(form.anio_desde),
    anio_hasta: form.anio_hasta === "" ? null : Number(form.anio_hasta),
    anio_aproximado: Boolean(form.anio_aproximado),
    observaciones: form.observaciones,
  };
}

export default function Catalogo() {
  const { ask, dialog } = useConfirm();
  const [marcas, setMarcas] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [modelos, setModelos] = useState([]);
  const [modelo, setModelo] = useState(null);
  const [variante, setVariante] = useState(null);
  const [marcaId, setMarcaId] = useState("");
  const [tipoId, setTipoId] = useState("");
  const [nuevaMarca, setNuevaMarca] = useState("");
  const [nuevoTipo, setNuevoTipo] = useState("");
  const [nuevoModelo, setNuevoModelo] = useState("");
  const [form, setForm] = useState(emptyVariante);
  const [pieza, setPieza] = useState({ name: "", funcion: "", tipo_pieza: "inducido", tipo_libre: "", codigo_original: "", posicion: "", cantidad: 1 });
  const [parte, setParte] = useState(null);
  const [medicion, setMedicion] = useState({ atributo: "", valor: "", unidad: "" });
  const [compat, setCompat] = useState({ equivalente_id: "", estado: "pendiente", evidencia: "", nota: "", fuente_titulo: "", fuente_url: "", fuente_clase: "manual" });
  const [equivalencias, setEquivalencias] = useState([]);
  const [comparacion, setComparacion] = useState(null);
  const [cotizacion, setCotizacion] = useState({ precio: "", moneda: "ARS", proveedor: "", url: "", disponibilidad: "", variante_texto: "" });
  const [zona, setZona] = useState({ documento_id: "", posicion: "", x: "", y: "", w: "", h: "" });
  const [propuesta, setPropuesta] = useState(null);
  const [busqueda, setBusqueda] = useState("");
  const [resultado, setResultado] = useState(null);
  const [error, setError] = useState("");
  const [bomJson, setBomJson] = useState(SKIL_BOM_EXAMPLE);
  const [bomNotice, setBomNotice] = useState("");
  const [platformBom, setPlatformBom] = useState([]);
  const [linkVariantIds, setLinkVariantIds] = useState([]);

  const loadBase = async () => {
    const [brandRows, typeRows] = await Promise.all([getMarcas(), getTipos()]);
    setMarcas(brandRows);
    setTipos(typeRows);
  };

  useEffect(() => {
    loadBase().catch((err) => setError(err.message || "No se pudo abrir el catálogo"));
  }, []);

  const elegirMarca = async (id) => {
    setMarcaId(String(id));
    setModelo(null);
    setVariante(null);
    setParte(null);
    setPropuesta(null);
    const rows = await getModelos(id, tipoId || undefined);
    setModelos(rows);
  };

  const elegirTipo = async (id) => {
    setTipoId(String(id));
    setModelo(null);
    setVariante(null);
    if (!marcaId) return;
    const rows = await getModelos(marcaId, id);
    setModelos(rows);
  };

  const elegirModelo = async (id) => {
    const data = await getModelo(id);
    setModelo(data);
    setVariante(null);
    setParte(null);
    setPropuesta(null);
    setPlatformBom(await getComponentesModelo(id));
    setLinkVariantIds((data.variantes || []).map((row) => row.id));
  };

  const abrirVariante = async (id) => {
    const data = await getVariante(id);
    setVariante(data);
    setForm({
      codigo_fabricante: data.codigo_fabricante || "",
      denominacion: data.denominacion || "",
      tension: data.tension || "",
      frecuencia: data.frecuencia || "",
      potencia: data.potencia || "",
      velocidad: data.velocidad || "",
      anio_desde: data.anio_desde ?? "",
      anio_hasta: data.anio_hasta ?? "",
      anio_aproximado: Boolean(data.anio_aproximado),
      observaciones: data.observaciones || "",
    });
    setParte(null);
    setComparacion(null);
    setPropuesta(null);
    if (data.modelo?.id) {
      setMarcaId(String(data.modelo.marca_id));
      setTipoId(String(data.modelo.tipo_id));
      setModelo(await getModelo(data.modelo.id));
      setModelos(await getModelos(data.modelo.marca_id, data.modelo.tipo_id));
    }
  };

  const run = async (action, confirm) => {
    if (confirm) {
      const ok = await ask(confirm);
      if (!ok) return;
    }
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err.message || "No se pudo guardar");
    }
  };

  const foto = (variante?.documentos || []).find((item) => item.kind === "foto");
  const manual = (variante?.documentos || []).find((item) => item.kind === "manual_usuario");

  return (
    <Dashboard title="Catálogo técnico">
      {dialog}
      {error && <div className="alert alert-danger">{error}</div>}
      <form
        className="d-flex gap-2 mb-3"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            setResultado(await buscarCatalogo(busqueda));
          });
        }}
      >
        <input className="form-control" value={busqueda} onChange={(event) => setBusqueda(event.target.value)} placeholder="Marca, modelo, código, pieza o posición" />
        <button className="btn btn-primary" type="submit">Buscar</button>
      </form>
      {resultado && (
        <div className="border rounded p-3 mb-3">
          <div className="fw-semibold mb-2">Resultado</div>
          {(resultado.variantes || []).map((row) => (
            <button key={`v-${row.id}`} type="button" className="btn btn-link" onClick={() => run(() => abrirVariante(row.id))}>
              Variante {row.codigo_fabricante || row.denominacion || row.id}
            </button>
          ))}
          {(resultado.modelos || []).map((row) => (
            <button key={`m-${row.id}`} type="button" className="btn btn-link" onClick={() => run(async () => { setMarcaId(String(row.marca_id)); setTipoId(String(row.tipo_id)); await elegirModelo(row.id); })}>
              {row.marca} {row.name}
            </button>
          ))}
          {(resultado.componentes || []).map((row) => (
            <button key={`c-${row.id}`} type="button" className="btn btn-link" onClick={() => run(async () => setParte(await getParte(row.id)))}>
              {row.name}{row.codigo_original ? ` · ${row.codigo_original}` : ""}
            </button>
          ))}
          {(resultado.marcas || []).map((row) => (
            <button key={`b-${row.id}`} type="button" className="btn btn-link" onClick={() => run(() => elegirMarca(row.id))}>{row.name}</button>
          ))}
        </div>
      )}
      <div className="row g-3">
        <div className="col-12 col-lg-4">
          <div className="fw-semibold mb-2">Marca</div>
          <div className="list-group mb-2">
            {marcas.map((row) => (
              <button key={row.id} type="button" className={`list-group-item list-group-item-action ${String(marcaId) === String(row.id) ? "active" : ""}`} onClick={() => run(() => elegirMarca(row.id))}>
                {row.name}
              </button>
            ))}
          </div>
          <form className="d-flex gap-2 mb-3" onSubmit={(event) => event.preventDefault()}>
            <input className="form-control form-control-sm" value={nuevaMarca} onChange={(event) => setNuevaMarca(event.target.value)} placeholder="Nueva marca" />
            <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => run(async () => { await createMarca(nuevaMarca); setNuevaMarca(""); await loadBase(); }, { title: "Agregar marca", message: `¿Agregar la marca "${nuevaMarca.trim()}"?`, confirmLabel: "Agregar" })}>Agregar</button>
          </form>
          {marcaId && (
            <button className="btn btn-sm btn-outline-danger mb-3" type="button" onClick={() => run(async () => { await deleteMarca(marcaId); setMarcaId(""); setModelos([]); await loadBase(); }, { title: "Quitar marca", message: "¿Quitar esta marca del catálogo?", confirmLabel: "Quitar", tone: "danger" })}>Quitar marca</button>
          )}
          <div className="fw-semibold mb-2">Tipo de máquina</div>
          <div className="list-group mb-2">
            {tipos.map((row) => (
              <button key={row.id} type="button" className={`list-group-item list-group-item-action ${String(tipoId) === String(row.id) ? "active" : ""}`} onClick={() => run(() => elegirTipo(row.id))}>
                {row.name}
              </button>
            ))}
          </div>
          <form className="d-flex gap-2 mb-3" onSubmit={(event) => event.preventDefault()}>
            <input className="form-control form-control-sm" value={nuevoTipo} onChange={(event) => setNuevoTipo(event.target.value)} placeholder="Nuevo tipo" />
            <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => run(async () => { await createTipo(nuevoTipo); setNuevoTipo(""); await loadBase(); }, { title: "Agregar tipo", message: `¿Agregar el tipo "${nuevoTipo.trim()}"?`, confirmLabel: "Agregar" })}>Agregar</button>
          </form>
          <div className="fw-semibold mb-2">Modelo</div>
          <div className="list-group mb-2">
            {modelos.map((row) => (
              <button key={row.id} type="button" className={`list-group-item list-group-item-action ${modelo?.id === row.id ? "active" : ""}`} onClick={() => run(() => elegirModelo(row.id))}>
                {row.name}
              </button>
            ))}
          </div>
          {marcaId && tipoId && (
            <form className="d-flex gap-2" onSubmit={(event) => event.preventDefault()}>
              <input className="form-control form-control-sm" value={nuevoModelo} onChange={(event) => setNuevoModelo(event.target.value)} placeholder="Nuevo modelo" />
              <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => run(async () => { await createModelo({ marca_id: Number(marcaId), tipo_id: Number(tipoId), name: nuevoModelo }); setNuevoModelo(""); setModelos(await getModelos(marcaId, tipoId)); }, { title: "Agregar modelo", message: `¿Agregar el modelo "${nuevoModelo.trim()}"?`, confirmLabel: "Agregar" })}>Agregar</button>
            </form>
          )}
        </div>
        <div className="col-12 col-lg-8">
          {modelo && (
            <div className="mb-3">
              <div className="d-flex justify-content-between align-items-center">
                <h2 className="h5 mb-0">{modelo.marca} · {modelo.tipo} · {modelo.name}</h2>
                <button className="btn btn-sm btn-outline-danger" type="button" onClick={() => run(async () => { await deleteModelo(modelo.id); setModelo(null); setVariante(null); setPlatformBom([]); if (marcaId) setModelos(await getModelos(marcaId, tipoId || undefined)); }, { title: "Quitar modelo", message: `¿Quitar el modelo "${modelo.name}"?`, confirmLabel: "Quitar", tone: "danger" })}>Quitar modelo</button>
              </div>
              <div className="d-flex flex-wrap gap-2 mt-2">
                {(modelo.variantes || []).map((row) => (
                  <button key={row.id} type="button" className={`btn btn-sm ${variante?.id === row.id ? "btn-dark" : "btn-outline-dark"}`} onClick={() => run(() => abrirVariante(row.id))}>
                    {row.codigo_fabricante || row.denominacion || `Variante ${row.id}`}
                  </button>
                ))}
              </div>
              <button className="btn btn-sm btn-outline-primary mt-2 me-2" type="button" onClick={() => run(async () => { const created = await createVariante({ ...variantePayload(modelo.id, emptyVariante) }); const fresh = await getModelo(modelo.id); setModelo(fresh); setPlatformBom(await getComponentesModelo(modelo.id)); await abrirVariante(created.id); }, { title: "Nueva variante", message: `¿Crear una variante nueva en ${modelo.name}?`, confirmLabel: "Crear" })}>Nueva variante</button>
              <div className="border rounded p-3 mt-3">
                <div className="fw-semibold mb-1">Cargar ficha / BOM de plataforma</div>
                <p className="small text-secondary mb-2">Pegá JSON con marca, variantes y filas de componentes con códigos OEM. Sirve para fichas tipo Skil 6460.</p>
                <textarea className="form-control form-control-sm font-monospace" rows="8" value={bomJson} onChange={(event) => setBomJson(event.target.value)} />
                <div className="d-flex flex-wrap gap-2 mt-2">
                  <button
                    className="btn btn-sm btn-primary"
                    type="button"
                    onClick={() => run(async () => {
                      const payload = JSON.parse(bomJson);
                      const result = await importBom(payload);
                      setBomNotice(`Cargado: ${result.componentes?.length || 0} piezas, ${result.aplicaciones_creadas || 0} vínculos.`);
                      await loadBase();
                      setMarcaId(String(result.marca.id));
                      setTipoId(String(result.tipo.id));
                      setModelos(await getModelos(result.marca.id, result.tipo.id));
                      await elegirModelo(result.modelo.id);
                    }, { title: "Importar ficha", message: "¿Cargar esta ficha/BOM al catálogo? Se crean o reutilizan marca, modelo, variantes y componentes.", confirmLabel: "Importar" })}
                  >
                    Importar ficha
                  </button>
                  <button className="btn btn-sm btn-outline-secondary" type="button" onClick={() => setBomJson(SKIL_BOM_EXAMPLE)}>Ejemplo Skil 6460</button>
                </div>
                {bomNotice && <div className="alert alert-success py-2 mt-2 mb-0">{bomNotice}</div>}
              </div>
              {platformBom.length > 0 && (
                <div className="border rounded p-3 mt-3">
                  <div className="fw-semibold mb-2">BOM de la plataforma</div>
                  {Object.values(platformBom.reduce((acc, row) => {
                    const key = `${row.id}|${row.codigo_original || ""}`;
                    if (!acc[key]) {
                      acc[key] = { ...row, variantes: [] };
                    }
                    if (row.codigo_fabricante && !acc[key].variantes.includes(row.codigo_fabricante)) {
                      acc[key].variantes.push(row.codigo_fabricante);
                    }
                    return acc;
                  }, {})).map((row) => (
                    <div key={`${row.id}-${row.codigo_original}`} className="small border-bottom py-1">
                      <button type="button" className="btn btn-link p-0" onClick={() => run(async () => setParte(await getParte(row.id)))}>
                        {row.name}{row.codigo_original ? ` · ${row.codigo_original}` : ""}
                      </button>
                      <div className="text-secondary">Entra en {modelo.marca}: {row.variantes.join(", ") || "variantes de la plataforma"}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {variante && (
            <div className="border rounded p-3">
              <div className="d-flex justify-content-between">
                <h2 className="h5">Variante {variante.codigo_fabricante || variante.denominacion}</h2>
                <button className="btn btn-sm btn-outline-danger" type="button" onClick={() => run(async () => { await deleteVariante(variante.id); setVariante(null); if (modelo) setModelo(await getModelo(modelo.id)); }, { title: "Quitar variante", message: `¿Quitar la variante ${variante.codigo_fabricante || variante.denominacion || variante.id}?`, confirmLabel: "Quitar", tone: "danger" })}>Quitar variante</button>
              </div>
              {variante.aviso && <p>{variante.aviso}</p>}
              {variante.despiece_url && <p><a href={variante.despiece_url} target="_blank" rel="noreferrer">Buscador oficial de recambios</a></p>}
              {foto?.url && (
                <div className="position-relative d-inline-block mb-3">
                  <img src={foto.url} alt={foto.titulo} className="img-fluid border rounded" style={{ maxHeight: 220 }} />
                  {(foto.zonas || []).map((item) => (
                    <button key={item.id} type="button" className="position-absolute border border-primary bg-primary bg-opacity-25" style={{ left: `${item.x}%`, top: `${item.y}%`, width: `${item.w}%`, height: `${item.h}%` }} title={item.posicion || "Pieza"} />
                  ))}
                </div>
              )}
              {manual?.url && <iframe title={manual.titulo} src={manual.url} className="w-100 border rounded mb-3" style={{ height: 420 }} />}
              <div className="d-flex flex-column gap-1 mb-3">
                {(variante.documentos || []).map((item) => (
                  <a key={item.id} href={item.url} target="_blank" rel="noreferrer">{item.titulo}</a>
                ))}
              </div>
              <div className="row g-2 mb-3">
                {[
                  ["codigo_fabricante", "Código de fabricante"],
                  ["denominacion", "Número de pedido"],
                  ["tension", "Tensión"],
                  ["frecuencia", "Frecuencia"],
                  ["potencia", "Potencia"],
                  ["velocidad", "Velocidad"],
                  ["anio_desde", "Año desde"],
                  ["anio_hasta", "Año hasta"],
                ].map(([key, label]) => (
                  <div className="col-6" key={key}>
                    <input className="form-control form-control-sm" placeholder={label} value={form[key]} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} />
                  </div>
                ))}
                <div className="col-12">
                  <textarea className="form-control form-control-sm" rows="2" placeholder="Observaciones" value={form.observaciones} onChange={(event) => setForm((current) => ({ ...current, observaciones: event.target.value }))} />
                </div>
              </div>
              <div className="d-flex gap-2 mb-3">
                <button className="btn btn-sm btn-primary" type="button" onClick={() => run(async () => setVariante(await updateVariante(variante.id, variantePayload(variante.modelo_id, form))), { title: "Guardar variante", message: "¿Guardar los datos de esta variante?", confirmLabel: "Guardar" })}>Guardar variante</button>
                <button className="btn btn-sm btn-outline-secondary" type="button" onClick={() => run(async () => setPropuesta(await getPropuesta(variante.id)))}>Leer ficha oficial</button>
              </div>
              {propuesta && (
                <div className="border rounded p-2 mb-3">
                  <div className="fw-semibold">Datos leídos, todavía sin guardar</div>
                  {propuesta.aviso_codigo && <p className="mb-1">{propuesta.aviso_codigo}</p>}
                  <p className="small mb-2">{[propuesta.potencia, propuesta.velocidad, propuesta.tension, propuesta.frecuencia, propuesta.denominacion, propuesta.observaciones].filter(Boolean).join(" · ") || "La página no trajo datos nuevos."}</p>
                  <button
                    className="btn btn-sm btn-outline-primary"
                    type="button"
                    onClick={() => run(async () => {
                      const next = { ...form };
                      ["potencia", "velocidad", "tension", "frecuencia", "denominacion", "observaciones"].forEach((key) => {
                        if (propuesta[key]) next[key] = propuesta[key];
                      });
                      if (propuesta.codigo_fabricante && !propuesta.aviso_codigo) next.codigo_fabricante = propuesta.codigo_fabricante;
                      const saved = await updateVariante(variante.id, variantePayload(variante.modelo_id, next));
                      const known = new Set((saved.documentos || []).map((item) => item.url));
                      for (const doc of propuesta.documentos || []) {
                        if (doc.url && !known.has(doc.url)) {
                          await createDocumento({ variante_id: variante.id, kind: doc.kind, titulo: doc.titulo, url: doc.url });
                        }
                      }
                      setForm(next);
                      setVariante(await getVariante(variante.id));
                      setPropuesta(null);
                    }, { title: "Guardar ficha", message: "¿Guardar estos datos leídos en la variante?", confirmLabel: "Guardar" })}
                  >
                    Guardar estos datos
                  </button>
                </div>
              )}
              <h3 className="h6">Componentes</h3>
              {(variante.componentes || []).length === 0 && <p className="small">No hay componentes cargados.</p>}
              {(variante.componentes || []).map((row) => (
                <div key={row.aplicacion_id} className="d-flex justify-content-between border-bottom py-1">
                  <button type="button" className="btn btn-link p-0" onClick={() => run(async () => { setParte(await getParte(row.id)); setEquivalencias([]); setComparacion(null); })}>
                    {row.posicion ? `${row.posicion}. ` : ""}{row.name}{row.codigo_original ? ` · ${row.codigo_original}` : ""}
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => run(async () => { await deleteAplicacion(row.aplicacion_id); setVariante(await getVariante(variante.id)); }, { title: "Quitar componente", message: `¿Quitar "${row.name}" de esta variante?`, confirmLabel: "Quitar", tone: "danger" })}>Quitar</button>
                </div>
              ))}
              <div className="row g-2 mt-2">
                <div className="col-6"><input className="form-control form-control-sm" placeholder="Nombre" value={pieza.name} onChange={(event) => setPieza((current) => ({ ...current, name: event.target.value }))} /></div>
                <div className="col-6"><input className="form-control form-control-sm" placeholder="Para qué sirve" value={pieza.funcion} onChange={(event) => setPieza((current) => ({ ...current, funcion: event.target.value }))} /></div>
                <div className="col-4">
                  <select className="form-select form-select-sm" value={pieza.tipo_pieza} onChange={(event) => setPieza((current) => ({ ...current, tipo_pieza: event.target.value }))}>
                    {TIPOS_PIEZA.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </div>
                <div className="col-4"><input className="form-control form-control-sm" placeholder="Código" value={pieza.codigo_original} onChange={(event) => setPieza((current) => ({ ...current, codigo_original: event.target.value }))} /></div>
                <div className="col-2"><input className="form-control form-control-sm" placeholder="Pos." value={pieza.posicion} onChange={(event) => setPieza((current) => ({ ...current, posicion: event.target.value }))} /></div>
                <div className="col-2"><input className="form-control form-control-sm" placeholder="Cant." value={pieza.cantidad} onChange={(event) => setPieza((current) => ({ ...current, cantidad: event.target.value }))} /></div>
                {pieza.tipo_pieza === "otro" && (
                  <div className="col-12"><input className="form-control form-control-sm" placeholder="Tipo de pieza" value={pieza.tipo_libre} onChange={(event) => setPieza((current) => ({ ...current, tipo_libre: event.target.value }))} /></div>
                )}
              </div>
              {(modelo?.variantes || []).length > 0 && (
                <div className="mt-2">
                  <div className="small fw-semibold mb-1">También vincular a estas variantes</div>
                  <div className="d-flex flex-wrap gap-2">
                    {(modelo.variantes || []).map((row) => {
                      const checked = linkVariantIds.includes(row.id) || row.id === variante.id;
                      return (
                        <label key={row.id} className="form-check form-check-inline small mb-0">
                          <input
                            className="form-check-input"
                            type="checkbox"
                            checked={checked}
                            disabled={row.id === variante.id}
                            onChange={(event) => {
                              setLinkVariantIds((current) => {
                                if (event.target.checked) return Array.from(new Set([...current, row.id]));
                                return current.filter((id) => id !== row.id);
                              });
                            }}
                          />
                          {row.codigo_fabricante || row.denominacion || row.id}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <button
                className="btn btn-sm btn-outline-primary mt-2"
                type="button"
                onClick={() => run(async () => {
                  const created = await createComponente({
                    name: pieza.name,
                    funcion: pieza.funcion,
                    tipo_pieza: pieza.tipo_pieza === "otro" ? pieza.tipo_libre : pieza.tipo_pieza,
                    codigo_original: pieza.codigo_original,
                  });
                  const targets = Array.from(new Set([variante.id, ...linkVariantIds]));
                  if (targets.length > 1) {
                    await createAplicacionesBulk({
                      componente_id: created.id,
                      variante_ids: targets,
                      posicion: pieza.posicion,
                      cantidad: Number(pieza.cantidad) || 1,
                    });
                  } else {
                    await createAplicacion({
                      componente_id: created.id,
                      variante_id: variante.id,
                      posicion: pieza.posicion,
                      cantidad: Number(pieza.cantidad) || 1,
                    });
                  }
                  setPieza({ name: "", funcion: "", tipo_pieza: "inducido", tipo_libre: "", codigo_original: "", posicion: "", cantidad: 1 });
                  setVariante(await getVariante(variante.id));
                  if (modelo) setPlatformBom(await getComponentesModelo(modelo.id));
                }, { title: "Agregar componente", message: `¿Agregar "${pieza.name.trim() || "este componente"}" a la variante?`, confirmLabel: "Agregar" })}
              >
                Agregar componente
              </button>
              {parte && (
                <div className="border rounded p-3 mt-3">
                  <h3 className="h6">{parte.name}</h3>
                  <p>{parte.funcion}</p>
                  {parte.codigo_original && <p className="mb-1">Código {parte.codigo_original}</p>}
                  <p className="small">Tipo de pieza: {parte.tipo_pieza}. Una equivalencia probable no figura como confirmada.</p>
                  <div className="fw-semibold small mt-2">Usos / Entra en</div>
                  <table className="table table-sm small mb-2">
                    <thead>
                      <tr>
                        <th>Marca</th>
                        <th>Modelo</th>
                        <th>Variante</th>
                        <th>Pos.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(parte.usos || []).map((row) => (
                        <tr key={row.aplicacion_id}>
                          <td>{row.modelo?.marca || ""}</td>
                          <td>{row.modelo?.name || ""}</td>
                          <td>{row.codigo_fabricante || row.denominacion || ""}</td>
                          <td>{row.posicion || ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {(parte.usos || []).length === 0 && <p className="small text-secondary">Sin usos cargados.</p>}
                  {(modelo?.variantes || []).length > 0 && (
                    <button
                      className="btn btn-sm btn-outline-primary mb-2"
                      type="button"
                      onClick={() => run(async () => {
                        const targets = Array.from(new Set([variante.id, ...linkVariantIds]));
                        await createAplicacionesBulk({
                          componente_id: parte.id,
                          variante_ids: targets,
                          cantidad: 1,
                        });
                        setParte(await getParte(parte.id));
                        setVariante(await getVariante(variante.id));
                        if (modelo) setPlatformBom(await getComponentesModelo(modelo.id));
                      }, { title: "Vincular componente", message: `¿Vincular "${parte.name}" a las variantes marcadas?`, confirmLabel: "Vincular" })}
                    >
                      Vincular a variantes marcadas
                    </button>
                  )}
                  <h4 className="h6 mt-3">Mediciones</h4>
                  {(parte.mediciones || []).map((row) => <div key={row.id} className="small">{row.atributo}: {row.valor} {row.unidad}</div>)}
                  <div className="d-flex gap-2 mt-2">
                    <input className="form-control form-control-sm" placeholder="Atributo" value={medicion.atributo} onChange={(event) => setMedicion((current) => ({ ...current, atributo: event.target.value }))} />
                    <input className="form-control form-control-sm" placeholder="Valor" value={medicion.valor} onChange={(event) => setMedicion((current) => ({ ...current, valor: event.target.value }))} />
                    <input className="form-control form-control-sm" placeholder="Unidad" value={medicion.unidad} onChange={(event) => setMedicion((current) => ({ ...current, unidad: event.target.value }))} />
                    <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => run(async () => { await createMedicion({ componente_id: parte.id, ...medicion }); setParte(await getParte(parte.id)); setMedicion({ atributo: "", valor: "", unidad: "" }); }, { title: "Anotar medición", message: `¿Guardar la medición "${medicion.atributo || "sin nombre"}"?`, confirmLabel: "Anotar" })}>Anotar</button>
                  </div>
                  <button className="btn btn-sm btn-outline-secondary mt-2" type="button" onClick={() => run(async () => setComparacion(await compararPieza(parte.id)))}>Comparar medidas</button>
                  {comparacion && (
                    <div className="mt-2">
                      <p className="small">{comparacion.aviso}</p>
                      {(comparacion.sin_medir || []).length > 0 && <p className="small">Sin medir en esta pieza: {comparacion.sin_medir.join(", ")}.</p>}
                      {(comparacion.candidatos || []).length === 0 && <p className="small">No hay otra pieza de este tipo para comparar.</p>}
                      {(comparacion.candidatos || []).map((row) => (
                        <div key={row.componente.id} className="small border rounded p-2 mb-2">
                          <div>{row.componente.name}</div>
                          {row.coinciden.length > 0 && <div>Coinciden: {row.coinciden.join(", ")}</div>}
                          {row.difieren.map((item) => <div key={item.atributo}>Difiere {item.atributo}: {item.origen} / {item.otro}</div>)}
                          {row.faltan.map((item) => <div key={item.atributo}>Falta {item.atributo}</div>)}
                        </div>
                      ))}
                    </div>
                  )}
                  <h4 className="h6 mt-3">Equivalencias</h4>
                  <button className="btn btn-sm btn-link px-0" type="button" onClick={() => run(async () => setEquivalencias(await buscarCompatibilidades({ origen_id: parte.id })))}>Ver las cargadas</button>
                  {equivalencias.map((row) => (
                    <div key={row.id} className="small border rounded p-2 mb-2">
                      <div>{row.origen} → {row.equivalente}</div>
                      <div>{row.estado_label}{(row.estado === "probable" || row.estado === "pendiente") ? ". No está confirmada." : ""}</div>
                      <div>{row.evidencia}</div>
                      <div>{row.user_name} · {row.verificado_en}</div>
                      {(row.validaciones || []).length > 1 && <div>Validaciones anteriores: {row.validaciones.length}</div>}
                      <button className="btn btn-sm btn-outline-dark mt-1" type="button" onClick={() => run(async () => { await updateCompatibilidad(row.id, { origen_id: row.origen_id, equivalente_id: row.equivalente_id, estado: "incompatible", evidencia: row.evidencia || "Rechazada por un administrador", nota: row.nota, fuente_id: row.fuente?.id }); setEquivalencias(await buscarCompatibilidades({ origen_id: parte.id })); }, { title: "Marcar incompatible", message: "¿Marcar esta equivalencia como incompatible?", confirmLabel: "Marcar", tone: "danger" })}>Marcar incompatible</button>
                    </div>
                  ))}
                  <div className="row g-2 mt-1">
                    <div className="col-4"><input className="form-control form-control-sm" placeholder="Id de la otra pieza" value={compat.equivalente_id} onChange={(event) => setCompat((current) => ({ ...current, equivalente_id: event.target.value }))} /></div>
                    <div className="col-8">
                      <select className="form-select form-select-sm" value={compat.estado} onChange={(event) => setCompat((current) => ({ ...current, estado: event.target.value }))}>
                        {ESTADOS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </div>
                    <div className="col-12"><input className="form-control form-control-sm" placeholder="Evidencia" value={compat.evidencia} onChange={(event) => setCompat((current) => ({ ...current, evidencia: event.target.value }))} /></div>
                    <div className="col-6"><input className="form-control form-control-sm" placeholder="Fuente" value={compat.fuente_titulo} onChange={(event) => setCompat((current) => ({ ...current, fuente_titulo: event.target.value }))} /></div>
                    <div className="col-6"><input className="form-control form-control-sm" placeholder="URL de la fuente" value={compat.fuente_url} onChange={(event) => setCompat((current) => ({ ...current, fuente_url: event.target.value }))} /></div>
                  </div>
                  <button className="btn btn-sm btn-outline-primary mt-2" type="button" onClick={() => run(async () => { await createCompatibilidad({ origen_id: parte.id, equivalente_id: Number(compat.equivalente_id), estado: compat.estado, evidencia: compat.evidencia, nota: compat.nota, fuente_titulo: compat.fuente_titulo, fuente_url: compat.fuente_url, fuente_clase: compat.fuente_clase }); setEquivalencias(await buscarCompatibilidades({ origen_id: parte.id })); }, { title: "Guardar equivalencia", message: "¿Guardar esta equivalencia?", confirmLabel: "Guardar" })}>Guardar equivalencia</button>
                  <div className="mt-2">
                    <button className="btn btn-sm btn-outline-danger" type="button" onClick={() => run(async () => { await deleteComponente(parte.id); setParte(null); setVariante(await getVariante(variante.id)); }, { title: "Quitar pieza", message: `¿Quitar "${parte.name}" del catálogo?`, confirmLabel: "Quitar", tone: "danger" })}>Quitar la pieza del catálogo</button>
                  </div>
                </div>
              )}
              <h3 className="h6 mt-4">Cotización</h3>
              {(variante.cotizaciones || []).map((row) => (
                <div key={row.id} className="small">{row.precio} {row.moneda} · {row.proveedor}{row.variante_texto ? ` · ${row.variante_texto}` : ""}</div>
              ))}
              <div className="row g-2 mt-1">
                <div className="col-3"><input className="form-control form-control-sm" placeholder="Precio" value={cotizacion.precio} onChange={(event) => setCotizacion((current) => ({ ...current, precio: event.target.value }))} /></div>
                <div className="col-2"><input className="form-control form-control-sm" placeholder="Moneda" value={cotizacion.moneda} onChange={(event) => setCotizacion((current) => ({ ...current, moneda: event.target.value }))} /></div>
                <div className="col-4"><input className="form-control form-control-sm" placeholder="Proveedor" value={cotizacion.proveedor} onChange={(event) => setCotizacion((current) => ({ ...current, proveedor: event.target.value }))} /></div>
                <div className="col-3"><input className="form-control form-control-sm" placeholder="Variante" value={cotizacion.variante_texto} onChange={(event) => setCotizacion((current) => ({ ...current, variante_texto: event.target.value }))} /></div>
              </div>
              <button className="btn btn-sm btn-outline-primary mt-2" type="button" onClick={() => run(async () => { await createCotizacion({ variante_id: variante.id, precio: Number(cotizacion.precio), moneda: cotizacion.moneda, proveedor: cotizacion.proveedor, url: cotizacion.url, disponibilidad: cotizacion.disponibilidad, variante_texto: cotizacion.variante_texto || variante.codigo_fabricante }); setVariante(await getVariante(variante.id)); }, { title: "Guardar cotización", message: "¿Guardar esta cotización?", confirmLabel: "Guardar" })}>Guardar cotización</button>
              {foto && (
                <div className="mt-4">
                  <h3 className="h6">Zona sobre la foto</h3>
                  <p className="small">Porcentaje de 0 a 100. Solo se marca si la foto es la de esta variante.</p>
                  <div className="d-flex gap-2">
                    {["posicion", "x", "y", "w", "h"].map((key) => (
                      <input key={key} className="form-control form-control-sm" placeholder={key} value={zona[key]} onChange={(event) => setZona((current) => ({ ...current, [key]: event.target.value }))} />
                    ))}
                    <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => run(async () => { await createZona({ documento_id: foto.id, componente_id: parte?.id || null, posicion: zona.posicion, x: Number(zona.x), y: Number(zona.y), w: Number(zona.w), h: Number(zona.h) }); setVariante(await getVariante(variante.id)); }, { title: "Marcar zona", message: "¿Guardar esta zona sobre la foto?", confirmLabel: "Marcar" })}>Marcar</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Dashboard>
  );
}
