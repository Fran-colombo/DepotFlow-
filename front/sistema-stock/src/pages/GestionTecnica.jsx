import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Dashboard from "./Dashboard";
import useAuth from "../hooks/useAuth";
import { searchItems } from "../api/items";
import {
  createComponente,
  createCotizacion,
  createEvento,
  createModelo,
  crearSolicitud,
  deleteComponente,
  despieceUrl,
  eventoFotoUrl,
  getDespiece,
  getEvaluacion,
  getFicha,
  listEventos,
  saveDecision,
  saveFicha,
  saveReglas,
  searchCatalog,
  uploadDespiece,
  uploadEventoFoto,
  usarArticuloTecnico,
  usarRepuestoTecnico,
} from "../api/tecnica";

const PANELS = [
  ["ficha", "Ficha"],
  ["historial", "Historial"],
  ["despiece", "Despiece"],
  ["evaluacion", "Evaluación"],
];

const emptyEvent = () => ({
  falla: "",
  sintomas: "",
  sospecha: "",
  diagnostico: "",
  reparacion: "",
  repuestos_texto: "",
  repuestos_comprados: "",
  costo_repuestos: "",
  mano_obra: "",
  otros_costos: "",
  tecnico: "",
  fecha_ingreso: "",
  fecha_fin: "",
  estado_tecnico: "",
});

const emptyModel = () => ({
  marca: "",
  nombre: "",
  numero_comercial: "",
  variante: "",
  tipo: "",
  tension: "",
  potencia: "",
  anio: "",
  anio_aproximado: false,
});

function pesos(value) {
  if (value == null || value === "") return "falta el costo";
  return `$ ${Number(value).toLocaleString("es-AR")}`;
}

function numOrNull(value) {
  if (value === "" || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function Field({ label, children }) {
  return (
    <div className="mb-3">
      <label className="form-label">{label}</label>
      {children}
    </div>
  );
}

const GestionTecnica = () => {
  const { unitId } = useParams();
  const { role } = useAuth();
  const admin = role === "admin" || role === "sysadmin";
  const [panel, setPanel] = useState("ficha");
  const [ficha, setFicha] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    setError("");
    getFicha(unitId)
      .then(setFicha)
      .catch((err) => {
        setFicha(null);
        setError(err.message || "No se pudo abrir la máquina");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [unitId]);

  const title = ficha ? `${ficha.code} · Gestión técnica` : "Gestión técnica";

  return (
    <Dashboard title={title}>
      <div className="d-flex flex-wrap justify-content-between gap-2 mb-3">
        <div className="d-flex flex-wrap gap-2">
          <Link to="/piezas?tab=maquinas" className="btn btn-outline-secondary btn-sm">Volver a máquinas</Link>
          {ficha?.item_id && (
            <Link
              to={`/piezas?item=${ficha.item_id}&code=${encodeURIComponent(ficha.code || "")}`}
              className="btn btn-outline-primary btn-sm"
            >
              Actualizar esta pieza
            </Link>
          )}
        </div>
        <Link to="/piezas?tab=repuestos" className="btn btn-outline-secondary btn-sm">Repuestos del depósito</Link>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      {loading && <p className="app-muted">Cargando…</p>}
      {ficha && (
        <>
          <div className="mb-2">
            <div className="fw-semibold">{ficha.name || ficha.item_name}</div>
            <div className="small text-secondary">{ficha.place} · {ficha.estado_label}</div>
          </div>
          {ficha.catalogo_error && <div className="alert alert-warning">{ficha.catalogo_error}</div>}
          <div className="btn-group mb-3 flex-wrap" role="group">
            {PANELS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`btn btn-sm ${panel === value ? "btn-primary" : "btn-outline-primary"}`}
                onClick={() => setPanel(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {panel === "ficha" && <FichaPanel ficha={ficha} admin={admin} onSaved={setFicha} />}
          {panel === "historial" && <HistorialPanel unitId={unitId} estados={ficha.estados} onStatus={() => load()} />}
          {panel === "despiece" && <DespiecePanel unitId={unitId} admin={admin} />}
          {panel === "evaluacion" && <EvaluacionPanel unitId={unitId} admin={admin} />}
        </>
      )}
    </Dashboard>
  );
};

function FichaPanel({ ficha, admin, onSaved }) {
  const [serie, setSerie] = useState(ficha.numero_serie || "");
  const [fecha, setFecha] = useState(ficha.fecha_adquisicion || "");
  const [notas, setNotas] = useState(ficha.observaciones_tecnicas || "");
  const [estado, setEstado] = useState(ficha.estado_tecnico || "funcionando");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState([]);
  const [catalogError, setCatalogError] = useState("");
  const [elegido, setElegido] = useState(ficha.modelo);
  const [aplicar, setAplicar] = useState(false);
  const [draft, setDraft] = useState(emptyModel);
  const [manual, setManual] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setSerie(ficha.numero_serie || "");
    setFecha(ficha.fecha_adquisicion || "");
    setNotas(ficha.observaciones_tecnicas || "");
    setEstado(ficha.estado_tecnico || "funcionando");
    setElegido(ficha.modelo);
  }, [ficha.id, ficha.numero_serie, ficha.fecha_adquisicion, ficha.observaciones_tecnicas, ficha.estado_tecnico, ficha.modelo]);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setHits([]);
      setCatalogError("");
      return undefined;
    }
    const timer = setTimeout(() => {
      searchCatalog(text)
        .then((res) => {
          setHits(res.resultados || []);
          setCatalogError(res.catalogo_error || "");
        })
        .catch((err) => setCatalogError(err.message || "No se pudo leer el catálogo"));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const etiqueta = elegido?.etiqueta || "";
  const textoDistinto = Boolean(ficha.modelo_texto && etiqueta && ficha.modelo_texto.trim().toLowerCase() !== etiqueta.trim().toLowerCase());
  const vinculoGuardado = Boolean(ficha.modelo && elegido && ficha.modelo.id === elegido.id);
  const pista = ficha.pista || {};
  const tieneIdentidad = Boolean(String(ficha.marca || "").trim() && String(ficha.codigo_fabricante || "").trim());

  const save = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await saveFicha(ficha.id, {
        modelo_tecnico_id: elegido?.id || null,
        desvincular: !elegido,
        aplicar_modelo: aplicar || !textoDistinto,
        numero_serie: serie,
        fecha_adquisicion: fecha,
        observaciones_tecnicas: notas,
        estado_tecnico: estado,
      });
      onSaved(saved);
      setNotice("Ficha guardada.");
      setAplicar(false);
    } catch (err) {
      setError(err.message || "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  };

  const create = async () => {
    setSaving(true);
    setError("");
    try {
      const created = await createModelo({
        ...draft,
        anio: draft.anio === "" ? null : Number(draft.anio),
      });
      setElegido(created);
      setDraft(emptyModel());
      setNotice("Modelo cargado en el catálogo. Guardá la ficha para vincularlo.");
    } catch (err) {
      setError(err.message || "No se pudo crear el modelo");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="row g-4">
      <div className="col-12 col-lg-6">
        <h2 className="h5">Esta máquina</h2>
        <p className="small text-secondary mb-2">
          {vinculoGuardado
            ? `Vinculada a ${ficha.modelo?.etiqueta}.`
            : elegido
              ? `Elegiste ${elegido.etiqueta}, pero todavía no está guardado.`
              : "Sin vínculo guardado."}
          {ficha.modelo_texto ? ` En repuestos figura como ${ficha.modelo_texto}.` : ""}
        </p>
        <Field label="Número de serie">
          <input className="form-control" value={serie} onChange={(e) => setSerie(e.target.value)} />
          <div className="form-text">Es el número grabado en esta máquina. Cada equipo tiene el suyo. No es el código del modelo ni el de la etiqueta del galpón, y no sirve para buscar el despiece.</div>
        </Field>
        <Field label="Fecha de adquisición">
          <input className="form-control" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </Field>
        <Field label="Estado">
          <select className="form-select" value={estado} onChange={(e) => setEstado(e.target.value)}>
            {(ficha.estados || []).map((row) => (
              <option key={row.value} value={row.value}>{row.label}</option>
            ))}
          </select>
          <div className="form-text">Cambiar el estado no tira la máquina ni mueve el stock.</div>
        </Field>
        <Field label="Observaciones">
          <textarea className="form-control" rows="3" value={notas} onChange={(e) => setNotas(e.target.value)} />
        </Field>
        {ficha.is_broken && <div className="small text-danger mb-2">En el depósito figura rota.</div>}
        {Array.isArray(ficha.spare_hints) && ficha.spare_hints.length > 0 && (
          <div className="alert alert-info">
            Hay repuestos en el depósito que coinciden con lo que se anotó al romperla.
            <ul className="mb-0 mt-2">
              {ficha.spare_hints.map((row) => (
                <li key={row.id}>{row.name}{row.part_number ? ` · ${row.part_number}` : ""} · salió de {row.source_code || "una máquina"}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="col-12 col-lg-6">
        <h2 className="h5">Catálogo</h2>
        <p className="small text-secondary">
          {tieneIdentidad
            ? `El despiece busca en la página de ${ficha.marca} con el código ${ficha.codigo_fabricante}. No usa el nombre de la pieza. Si el código está mal escrito, la página no aparece.`
            : pista.marca && (pista.codigo || pista.modelo)
              ? `Del nombre se lee ${pista.marca} ${pista.modelo || pista.codigo}. El despiece busca eso. Para dejarlo fijo, cargá la marca y el código en la pieza.`
              : `Del nombre «${pista.texto || ficha.name || "esta pieza"}» no se lee una marca ni un código. Esos dos datos, en la pieza, son los que abren la página del fabricante.`}
        </p>
        {!tieneIdentidad && (
          <>
            <Field label="Buscar un modelo ya cargado acá">
              <input
                className="form-control"
                value={query}
                placeholder="Solo modelos anotados en este sistema"
                onChange={(e) => setQuery(e.target.value)}
              />
            </Field>
            <p className="form-text">Este buscador no entra a la página del fabricante. Sirve si alguien ya anotó el modelo en el depósito.</p>
            {catalogError && <div className="alert alert-warning">{catalogError}</div>}
            {hits.length > 0 && (
              <div className="list-group mb-3">
                {hits.map((row) => (
                  <button key={row.id} type="button" className="list-group-item list-group-item-action" onClick={() => setElegido(row)}>
                    {row.etiqueta}
                  </button>
                ))}
              </div>
            )}
            {query.trim().length >= 2 && hits.length === 0 && !catalogError && (
              <p className="small">No hay un modelo anotado con ese nombre. La ficha del fabricante se abre desde Despiece, con la marca y el código de la pieza.</p>
            )}
          </>
        )}
        {elegido && (vinculoGuardado || !tieneIdentidad) && (
          <div className="border rounded p-3 mb-3">
            <div className="fw-semibold">{elegido.etiqueta}</div>
            <ul className="small mb-2">
              {(elegido.campos || []).map((field) => (
                <li key={field.key}>
                  {field.label}: {field.value || "no figura"}
                  {field.origen === "catalogo" ? " · del catálogo" : ""}
                </li>
              ))}
              <li>Número de serie: el de esta máquina, no el del modelo</li>
            </ul>
            <p className="small text-secondary mb-2">No hace falta completar lo que dice «no figura». La marca y el código del fabricante alcanzan para leer la página oficial.</p>
            {textoDistinto && (
              <label className="form-check">
                <input className="form-check-input" type="checkbox" checked={aplicar} onChange={(e) => setAplicar(e.target.checked)} />
                <span className="form-check-label">Usar “{elegido.etiqueta}” para los repuestos. Hoy dice “{ficha.modelo_texto}”.</span>
              </label>
            )}
            <button type="button" className="btn btn-sm btn-link px-0" onClick={() => setElegido(null)}>
              {vinculoGuardado ? "Quitar vínculo" : "Cancelar esta elección"}
            </button>
            <div className="form-text">
              {vinculoGuardado
                ? "Saca la asociación con este modelo. El modelo sigue en el catálogo y la máquina sigue en el depósito. Hay que guardar la ficha para que quede."
                : "Todavía no está vinculada. Si no cancelás, queda recién al tocar Guardar ficha."}
            </div>
          </div>
        )}
        {admin && !tieneIdentidad && (
          <div className="border rounded p-3">
            <button type="button" className="btn btn-link btn-sm px-0" onClick={() => setManual((open) => !open)}>
              {manual ? "Ocultar la carga manual" : "Cargar a mano un modelo que no está"}
            </button>
            {manual && <p className="small text-secondary">Si es otra variante, cargala como otro modelo. Dejá vacío lo que no se sabe. El número comercial es el código del modelo, el mismo para todas las máquinas iguales. No es el número de serie de esta.</p>}
            {manual && (
            <>
            {[
              ["marca", "Marca"],
              ["nombre", "Modelo"],
              ["numero_comercial", "Número comercial"],
              ["variante", "Variante"],
              ["tipo", "Tipo de herramienta"],
              ["tension", "Tensión"],
              ["potencia", "Potencia"],
            ].map(([key, label]) => (
              <input
                key={key}
                className="form-control form-control-sm mb-2"
                placeholder={label}
                value={draft[key]}
                onChange={(e) => setDraft((current) => ({ ...current, [key]: e.target.value }))}
              />
            ))}
            <input
              className="form-control form-control-sm mb-2"
              placeholder="Año"
              value={draft.anio}
              onChange={(e) => setDraft((current) => ({ ...current, anio: e.target.value }))}
            />
            <label className="form-check mb-2">
              <input
                className="form-check-input"
                type="checkbox"
                checked={draft.anio_aproximado}
                onChange={(e) => setDraft((current) => ({ ...current, anio_aproximado: e.target.checked }))}
              />
              <span className="form-check-label">El año es aproximado</span>
            </label>
            <button type="button" className="btn btn-sm btn-outline-primary" disabled={saving} onClick={create}>
              Agregar al catálogo
            </button>
            </>
            )}
          </div>
        )}
      </div>
      <div className="col-12">
        {error && <div className="alert alert-danger">{error}</div>}
        {notice && <div className="alert alert-success">{notice}</div>}
        <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>
          {saving ? "Guardando…" : "Guardar ficha"}
        </button>
      </div>
    </div>
  );
}

function HistorialPanel({ unitId, estados, onStatus }) {
  const [rows, setRows] = useState([]);
  const [draft, setDraft] = useState(emptyEvent);
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [articulos, setArticulos] = useState([]);
  const [articleQuery, setArticleQuery] = useState("");
  const [article, setArticle] = useState(null);
  const [articleCode, setArticleCode] = useState("");
  const [articleQty, setArticleQty] = useState("1");
  const [articleCost, setArticleCost] = useState("");
  const [pedido, setPedido] = useState({ name: "", part_number: "", quantity: "1", note: "" });
  const [eventoId, setEventoId] = useState(null);

  const load = () => {
    listEventos(unitId)
      .then((res) => {
        const list = res.eventos || [];
        setRows(list);
        if (!eventoId && list[0]) setEventoId(list[0].id);
      })
      .catch((err) => setError(err.message || "No se pudo leer el historial"));
  };

  useEffect(() => {
    load();
  }, [unitId]);

  useEffect(() => {
    const text = articleQuery.trim();
    if (text.length < 2) {
      setArticulos([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      searchItems(text).then((res) => setArticulos(Array.isArray(res) ? res.slice(0, 8) : [])).catch(() => setArticulos([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [articleQuery]);

  const set = (key) => (event) => setDraft((current) => ({ ...current, [key]: event.target.value }));

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const created = await createEvento(unitId, {
        ...draft,
        costo_repuestos: numOrNull(draft.costo_repuestos),
        mano_obra: numOrNull(draft.mano_obra),
        otros_costos: numOrNull(draft.otros_costos),
      });
      for (const file of files) {
        await uploadEventoFoto(created.id, file);
      }
      setDraft(emptyEvent());
      setFiles([]);
      setEventoId(created.id);
      load();
      onStatus();
    } catch (err) {
      setError(err.message || "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  };

  const useArticle = async () => {
    if (!eventoId || !article) return;
    setError("");
    try {
      await usarArticuloTecnico(unitId, {
        evento_id: eventoId,
        item_id: article.id,
        code: articleCode,
        quantity: Number(articleQty) || 1,
        costo: numOrNull(articleCost),
      });
      setArticle(null);
      setArticleQuery("");
      setArticleCode("");
      setArticleCost("");
      load();
    } catch (err) {
      setError(err.message || "No se pudo descontar");
    }
  };

  const askBuy = async () => {
    setError("");
    try {
      await crearSolicitud(unitId, {
        evento_id: eventoId,
        ...pedido,
        quantity: Number(pedido.quantity) || 1,
      });
      setPedido({ name: "", part_number: "", quantity: "1", note: "" });
      load();
    } catch (err) {
      setError(err.message || "No se pudo anotar el pedido");
    }
  };

  return (
    <div className="row g-4">
      <div className="col-12 col-lg-5">
        <h2 className="h5">Nuevo registro</h2>
        <p className="small text-secondary">Se agrega. No borra lo anterior.</p>
        {[
          ["falla", "Qué dejó de funcionar"],
          ["sintomas", "Síntomas"],
          ["sospecha", "Qué puede estar fallando"],
          ["diagnostico", "Diagnóstico"],
          ["reparacion", "Qué se reparó"],
          ["repuestos_texto", "Repuestos usados"],
          ["repuestos_comprados", "Repuestos comprados"],
          ["tecnico", "Técnico o responsable"],
        ].map(([key, label]) => (
          <textarea key={key} className="form-control form-control-sm mb-2" rows="2" placeholder={label} value={draft[key]} onChange={set(key)} />
        ))}
        <div className="row g-2">
          <div className="col-6"><input className="form-control form-control-sm" type="date" value={draft.fecha_ingreso} onChange={set("fecha_ingreso")} /></div>
          <div className="col-6"><input className="form-control form-control-sm" type="date" value={draft.fecha_fin} onChange={set("fecha_fin")} /></div>
          <div className="col-4"><input className="form-control form-control-sm" placeholder="Repuestos $" value={draft.costo_repuestos} onChange={set("costo_repuestos")} /></div>
          <div className="col-4"><input className="form-control form-control-sm" placeholder="Mano de obra $" value={draft.mano_obra} onChange={set("mano_obra")} /></div>
          <div className="col-4"><input className="form-control form-control-sm" placeholder="Otros $" value={draft.otros_costos} onChange={set("otros_costos")} /></div>
        </div>
        <select className="form-select form-select-sm my-2" value={draft.estado_tecnico} onChange={set("estado_tecnico")}>
          <option value="">Mismo estado</option>
          {(estados || []).map((row) => <option key={row.value} value={row.value}>{row.label}</option>)}
        </select>
        <input className="form-control form-control-sm mb-2" type="file" accept="image/*" multiple onChange={(e) => setFiles(Array.from(e.target.files || []))} />
        {error && <div className="alert alert-danger">{error}</div>}
        <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={save}>{saving ? "Guardando…" : "Agregar al historial"}</button>

        <h3 className="h6 mt-4">Usar un artículo del depósito</h3>
        <p className="small">Esto sí baja el stock. Elegí antes un registro del historial.</p>
        <select className="form-select form-select-sm mb-2" value={eventoId || ""} onChange={(e) => setEventoId(Number(e.target.value))}>
          <option value="">Registro</option>
          {rows.map((row) => <option key={row.id} value={row.id}>#{row.id} {row.falla || row.diagnostico || row.reparacion || "registro"}</option>)}
        </select>
        <input className="form-control form-control-sm mb-2" placeholder="Buscar artículo" value={articleQuery} onChange={(e) => setArticleQuery(e.target.value)} />
        {articulos.map((row) => (
          <button key={row.id} type="button" className="btn btn-sm btn-outline-secondary me-1 mb-1" onClick={() => setArticle(row)}>{row.name}</button>
        ))}
        {article && <div className="small mb-2">Elegido: {article.name}</div>}
        <input className="form-control form-control-sm mb-2" placeholder="Código, si tiene" value={articleCode} onChange={(e) => setArticleCode(e.target.value)} />
        <input className="form-control form-control-sm mb-2" placeholder="Cantidad" value={articleQty} onChange={(e) => setArticleQty(e.target.value)} />
        <input className="form-control form-control-sm mb-2" placeholder="Valor de reposición" value={articleCost} onChange={(e) => setArticleCost(e.target.value)} />
        <button type="button" className="btn btn-sm btn-outline-dark" disabled={!article || !eventoId} onClick={useArticle}>Descontar del stock</button>

        <h3 className="h6 mt-4">Si no hay stock</h3>
        <input className="form-control form-control-sm mb-2" placeholder="Qué comprar" value={pedido.name} onChange={(e) => setPedido((c) => ({ ...c, name: e.target.value }))} />
        <input className="form-control form-control-sm mb-2" placeholder="Código de pieza" value={pedido.part_number} onChange={(e) => setPedido((c) => ({ ...c, part_number: e.target.value }))} />
        <input className="form-control form-control-sm mb-2" placeholder="Cantidad" value={pedido.quantity} onChange={(e) => setPedido((c) => ({ ...c, quantity: e.target.value }))} />
        <textarea className="form-control form-control-sm mb-2" rows="2" placeholder="Nota" value={pedido.note} onChange={(e) => setPedido((c) => ({ ...c, note: e.target.value }))} />
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={askBuy}>Dejar pedido de compra</button>
      </div>
      <div className="col-12 col-lg-7">
        {rows.length === 0 && <p className="app-muted">Todavía no hay registros.</p>}
        {rows.map((row) => (
          <article key={row.id} className="border rounded p-3 mb-3">
            <div className="small text-secondary">{row.created_at ? row.created_at.slice(0, 10) : ""} · {row.user_name} · {row.estado_label}</div>
            {row.falla && <p className="mb-1"><strong>Falla.</strong> {row.falla}</p>}
            {row.sintomas && <p className="mb-1"><strong>Síntomas.</strong> {row.sintomas}</p>}
            {row.sospecha && <p className="mb-1"><strong>Sospecha.</strong> {row.sospecha}</p>}
            {row.diagnostico && <p className="mb-1"><strong>Diagnóstico.</strong> {row.diagnostico}</p>}
            {row.reparacion && <p className="mb-1"><strong>Reparación.</strong> {row.reparacion}</p>}
            {row.repuestos_texto && <p className="mb-1"><strong>Repuestos.</strong> {row.repuestos_texto}</p>}
            {row.repuestos_comprados && <p className="mb-1"><strong>Comprados.</strong> {row.repuestos_comprados}</p>}
            {row.tecnico && <p className="mb-1"><strong>Técnico.</strong> {row.tecnico}</p>}
            <div className="small">
              {row.fecha_ingreso && `Ingreso ${row.fecha_ingreso}. `}
              {row.fecha_fin && `Fin ${row.fecha_fin}. `}
              {row.mano_obra != null && `Mano de obra ${pesos(row.mano_obra)}. `}
              {row.otros_costos != null && `Otros ${pesos(row.otros_costos)}.`}
            </div>
            {row.usos?.length > 0 && (
              <ul className="small mb-0 mt-2">
                {row.usos.map((use) => (
                  <li key={use.id}>{use.name} × {use.quantity} · {use.costo == null ? "falta el costo" : pesos(use.costo)}</li>
                ))}
              </ul>
            )}
            <div className="d-flex flex-wrap gap-2 mt-2">
              {(row.fotos || []).map((foto) => (
                <img key={foto.id} src={eventoFotoUrl(row.id, foto)} alt="" style={{ width: 96, height: 96, objectFit: "cover" }} />
              ))}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function etiquetaManual(nombre) {
  const file = String(nombre || "");
  const lower = file.toLowerCase();
  const garantia = lower.includes("warranty") || lower.includes("vence") || lower.includes("garant");
  let label = garantia ? "Garantía" : "Manual";
  const mes = file.match(/_(20\d{2})(\d{2})(?:\.pdf)?$/i);
  if (mes) return `${label} ${mes[1]}-${mes[2]}`;
  const vence = file.match(/vence[_ -]+(\d{2})-(\d{2})-(20\d{2})/i);
  if (vence) return `${label} hasta ${vence[1]}/${vence[2]}/${vence[3]}`;
  return label;
}

function DespiecePanel({ unitId, admin }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState({ name: "", funcion: "", codigo_original: "", medidas: "", fallas: "" });
  const [selected, setSelected] = useState(null);
  const [imageStamp, setImageStamp] = useState(0);

  const load = () => {
    getDespiece(unitId)
      .then(setData)
      .catch((err) => setError(err.message || "No se pudo leer el despiece"));
  };

  useEffect(() => {
    load();
  }, [unitId]);

  const add = async () => {
    if (!data?.modelo?.id) return;
    setError("");
    try {
      await createComponente(data.modelo.id, draft);
      setDraft({ name: "", funcion: "", codigo_original: "", medidas: "", fallas: "" });
      load();
    } catch (err) {
      setError(err.message || "No se pudo agregar");
    }
  };

  const remove = async (id) => {
    setError("");
    try {
      await deleteComponente(id);
      if (selected?.id === id) setSelected(null);
      load();
    } catch (err) {
      setError(err.message || "No se pudo quitar");
    }
  };

  const upload = async (event) => {
    const file = event.target.files?.[0];
    if (!file || !data?.modelo?.id) return;
    setError("");
    try {
      await uploadDespiece(data.modelo.id, file);
      setImageStamp(Date.now());
      load();
    } catch (err) {
      setError(err.message || "No se pudo subir la imagen");
    }
  };

  if (!data) return error ? <div className="alert alert-danger">{error}</div> : <p className="app-muted">Cargando…</p>;

  return (
    <div>
      {data.aviso && <p>{data.aviso}</p>}
      {error && <div className="alert alert-danger">{error}</div>}
      {(data.publicado?.productos || []).map((product) => (
        <article key={product.url} className="border rounded p-3 mb-3">
          <div className="d-flex flex-column flex-sm-row gap-3 align-items-start">
            {product.imagen && (
              <img src={product.imagen} alt="" className="border rounded bg-white" style={{ width: 160, height: 160, objectFit: "contain" }} />
            )}
            <div>
              <h2 className="h5 mb-1">{product.titulo}</h2>
              <p className="small text-secondary mb-3">
                Publicado por {data.publicado.fuente || "el fabricante"}.
                {product.tension_confirmada ? " La tensión coincide con la cargada." : ""}
                {product.tensiones?.length && !product.tension_confirmada ? ` La página menciona ${product.tensiones.join(" V, ")} V.` : ""}
              </p>
              <div className="d-flex flex-wrap gap-2">
                <a className="btn btn-sm btn-outline-primary" href={product.url} target="_blank" rel="noreferrer">Ver la ficha en el sitio del fabricante</a>
                {(product.manuales || []).map((manual) => (
                  <a key={manual.url} className="btn btn-sm btn-outline-secondary" href={manual.url} target="_blank" rel="noreferrer">{etiquetaManual(manual.nombre)}</a>
                ))}
              </div>
            </div>
          </div>
        </article>
      ))}
      {data.tiene_imagen && data.modelo && (
        <img src={`${despieceUrl(data.modelo.id)}?v=${imageStamp || data.modelo.id}`} alt="Imagen guardada en el depósito" className="img-fluid border rounded mb-3" style={{ maxHeight: 420 }} />
      )}
      <div className="row g-3">
        <div className="col-12 col-lg-5">
          <div className="list-group">
            {(data.componentes || []).map((row) => (
              <button
                key={row.id}
                type="button"
                className={`list-group-item list-group-item-action ${selected?.id === row.id ? "active" : ""}`}
                onClick={() => setSelected(row)}
              >
                {row.name}
              </button>
            ))}
          </div>
          {(data.componentes || []).length === 0 && <p className="app-muted">No hay componentes cargados.</p>}
        </div>
        <div className="col-12 col-lg-7">
          {selected && (
            <div className="border rounded p-3">
              <h2 className="h5">{selected.name}</h2>
              <p>{selected.funcion}</p>
              {selected.codigo_original && <p className="mb-1">Código {selected.codigo_original}</p>}
              {selected.medidas && <p className="mb-1">Medidas: {selected.medidas}</p>}
              {selected.fallas && <p className="mb-1">Fallas habituales: {selected.fallas}</p>}
              {admin && (
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => remove(selected.id)}>Quitar del catálogo</button>
              )}
            </div>
          )}
        </div>
      </div>
      {admin && data.modelo && (
        <div className="border rounded p-3 mt-3">
          <div className="fw-semibold mb-2">Agregar componente</div>
          <input className="form-control form-control-sm mb-2" placeholder="Nombre" value={draft.name} onChange={(e) => setDraft((c) => ({ ...c, name: e.target.value }))} />
          <textarea className="form-control form-control-sm mb-2" rows="2" placeholder="Para qué sirve" value={draft.funcion} onChange={(e) => setDraft((c) => ({ ...c, funcion: e.target.value }))} />
          <input className="form-control form-control-sm mb-2" placeholder="Código original" value={draft.codigo_original} onChange={(e) => setDraft((c) => ({ ...c, codigo_original: e.target.value }))} />
          <input className="form-control form-control-sm mb-2" placeholder="Medidas" value={draft.medidas} onChange={(e) => setDraft((c) => ({ ...c, medidas: e.target.value }))} />
          <input className="form-control form-control-sm mb-2" placeholder="Fallas habituales" value={draft.fallas} onChange={(e) => setDraft((c) => ({ ...c, fallas: e.target.value }))} />
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={add}>Agregar</button>
          <div className="mt-3">
            <label className="form-label">Subir una imagen solo si el fabricante no la publicó</label>
            <input className="form-control form-control-sm" type="file" accept="image/*" onChange={upload} />
          </div>
        </div>
      )}
    </div>
  );
}

function EvaluacionPanel({ unitId, admin }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [quote, setQuote] = useState({ tipo: "repuesto", descripcion: "", marca: "", modelo: "", proveedor: "", url: "", fecha: "", precio: "", repuesto_id: "" });
  const [rules, setRules] = useState({ corte_reparar: 33, corte_reemplazar: 50 });
  const [decision, setDecision] = useState("pendiente");
  const [decisionNote, setDecisionNote] = useState("");
  const [eventoId, setEventoId] = useState("");
  const [eventos, setEventos] = useState([]);

  const load = () => {
    getEvaluacion(unitId)
      .then((res) => {
        setData(res);
        setRules(res.reglas || { corte_reparar: 33, corte_reemplazar: 50 });
        if (res.decision) {
          setDecision(res.decision.decision);
          setDecisionNote(res.decision.note || "");
        }
      })
      .catch((err) => setError(err.message || "No se pudo calcular"));
    listEventos(unitId).then((res) => setEventos(res.eventos || [])).catch(() => setEventos([]));
  };

  useEffect(() => {
    load();
  }, [unitId]);

  const addQuote = async () => {
    setError("");
    try {
      await createCotizacion(unitId, {
        ...quote,
        precio: numOrNull(quote.precio),
        repuesto_id: quote.repuesto_id ? Number(quote.repuesto_id) : null,
      });
      setQuote({ tipo: "repuesto", descripcion: "", marca: "", modelo: "", proveedor: "", url: "", fecha: "", precio: "", repuesto_id: "" });
      load();
    } catch (err) {
      setError(err.message || "No se pudo guardar la cotización");
    }
  };

  const saveRules = async () => {
    setError("");
    try {
      await saveReglas({ corte_reparar: Number(rules.corte_reparar), corte_reemplazar: Number(rules.corte_reemplazar) });
      load();
    } catch (err) {
      setError(err.message || "No se pudieron guardar las reglas");
    }
  };

  const saveChoice = async () => {
    setError("");
    try {
      await saveDecision(unitId, { decision, note: decisionNote });
      load();
    } catch (err) {
      setError(err.message || "No se pudo anotar la decisión");
    }
  };

  const markDepotSpare = async (spare) => {
    if (!eventoId) {
      setError("Elegí un registro del historial para anotar el uso.");
      return;
    }
    setError("");
    try {
      await usarRepuestoTecnico(unitId, { evento_id: Number(eventoId), repuesto_id: spare.id });
      load();
    } catch (err) {
      setError(err.message || "No se pudo marcar el repuesto");
    }
  };

  if (!data) return error ? <div className="alert alert-danger">{error}</div> : <p className="app-muted">Cargando…</p>;

  return (
    <div className="row g-4">
      <div className="col-12 col-lg-7">
        <h2 className="h6">Precios publicados</h2>
        {data.precio_error && <div className="alert alert-warning">{data.precio_error}</div>}
        {(data.publicados || []).length === 0 && !data.precio_error && (
          <p className="small">No hay un precio publicado para esta marca y este modelo.</p>
        )}
        {(data.publicados || []).map((row) => (
          <div key={row.url} className="border rounded p-2 mb-2">
            <a href={row.url} target="_blank" rel="noreferrer">{row.titulo}</a>
            <div className="small">{pesos(row.precio)} · {row.condicion} · {row.fuente} · {row.fecha}</div>
          </div>
        ))}
        <div className="alert alert-secondary">{data.recomendacion}</div>
        {Array.isArray(data.faltan) && data.faltan.length > 0 && (
          <p className="small">Sin costo cargado: {data.faltan.join(", ")}.</p>
        )}
        <p className="small">{data.aviso}</p>
        <ul>
          <li>Repuestos del depósito que hacen falta: {pesos(data.costo_deposito)}</li>
          <li>Ya usados en esta máquina: {pesos(data.costo_usados)}</li>
          <li>Para comprar: {pesos(data.costo_compra)}</li>
          <li>Mano de obra: {data.mano_obra == null ? "falta el costo" : pesos(data.mano_obra)}</li>
          <li>Otros: {data.otros_costos == null ? "falta el costo" : pesos(data.otros_costos)}</li>
          <li>Reparación: {data.reparacion == null ? "no se puede sumar" : pesos(data.reparacion)}</li>
          <li>Herramienta nueva: {data.reemplazo == null ? "falta el precio" : pesos(data.reemplazo)}</li>
        </ul>
        {data.reemplazo_detalle && (
          <p className="small">
            {data.reemplazo_detalle.marca} {data.reemplazo_detalle.modelo} · {data.reemplazo_detalle.proveedor}
            {data.reemplazo_detalle.fecha ? ` · ${data.reemplazo_detalle.fecha}` : ""}
            {data.reemplazo_detalle.url && <> · <a href={data.reemplazo_detalle.url} target="_blank" rel="noreferrer">ver publicación</a></>}
          </p>
        )}
        <h2 className="h6">En el depósito para este modelo</h2>
        {(data.repuestos_deposito || []).length === 0 && <p className="small">No hay repuestos disponibles anotados para este modelo.</p>}
        {(data.repuestos_deposito || []).map((row) => (
          <div key={row.id} className="border rounded p-2 mb-2">
            <div>{row.name}{row.part_number ? ` · ${row.part_number}` : ""}</div>
            <div className="small">{row.costo_faltante ? "Falta el costo. No se toma como gratis." : `Valor ${pesos(row.costo)}`}</div>
            <div className="small">Salió de {row.source_code || "una máquina"}{row.place ? ` · ${row.place}` : ""}</div>
            <button type="button" className="btn btn-sm btn-outline-dark mt-1" onClick={() => markDepotSpare(row)}>Marcar usado en esta máquina</button>
          </div>
        ))}
        <Field label="Registro del historial">
          <select className="form-select form-select-sm" value={eventoId} onChange={(e) => setEventoId(e.target.value)}>
            <option value="">Elegí uno</option>
            {eventos.map((row) => <option key={row.id} value={row.id}>#{row.id} {row.falla || row.diagnostico || "registro"}</option>)}
          </select>
        </Field>
        {data.decision && <p>Última decisión: {data.decision.decision}. {data.decision.note} {data.decision.user_name && `(${data.decision.user_name})`}</p>}
        {(data.solicitudes || []).length > 0 && (
          <>
            <h2 className="h6">Pedidos de compra</h2>
            <ul>{data.solicitudes.map((row) => <li key={row.id}>{row.name} × {row.quantity}{row.part_number ? ` · ${row.part_number}` : ""}</li>)}</ul>
          </>
        )}
      </div>
      <div className="col-12 col-lg-5">
        <h2 className="h6">Corregir un precio</h2>
        <p className="small text-secondary">Sirve si el precio publicado no es el de esta variante. Si no lo corregís, se usa el publicado.</p>
        <select className="form-select form-select-sm mb-2" value={quote.tipo} onChange={(e) => setQuote((c) => ({ ...c, tipo: e.target.value }))}>
          <option value="repuesto">Repuesto</option>
          <option value="herramienta">Herramienta nueva</option>
        </select>
        <input className="form-control form-control-sm mb-2" placeholder="Qué es" value={quote.descripcion} onChange={(e) => setQuote((c) => ({ ...c, descripcion: e.target.value }))} />
        <input className="form-control form-control-sm mb-2" placeholder="Marca" value={quote.marca} onChange={(e) => setQuote((c) => ({ ...c, marca: e.target.value }))} />
        <input className="form-control form-control-sm mb-2" placeholder="Modelo" value={quote.modelo} onChange={(e) => setQuote((c) => ({ ...c, modelo: e.target.value }))} />
        <input className="form-control form-control-sm mb-2" placeholder="Proveedor" value={quote.proveedor} onChange={(e) => setQuote((c) => ({ ...c, proveedor: e.target.value }))} />
        <input className="form-control form-control-sm mb-2" placeholder="URL" value={quote.url} onChange={(e) => setQuote((c) => ({ ...c, url: e.target.value }))} />
        <input className="form-control form-control-sm mb-2" type="date" value={quote.fecha} onChange={(e) => setQuote((c) => ({ ...c, fecha: e.target.value }))} />
        <input className="form-control form-control-sm mb-2" placeholder="Precio" value={quote.precio} onChange={(e) => setQuote((c) => ({ ...c, precio: e.target.value }))} />
        <select className="form-select form-select-sm mb-2" value={quote.repuesto_id} onChange={(e) => setQuote((c) => ({ ...c, repuesto_id: e.target.value }))}>
          <option value="">No es el valor de un repuesto del depósito</option>
          {(data.repuestos_deposito || []).map((row) => <option key={row.id} value={row.id}>Valor de {row.name}</option>)}
        </select>
        <button type="button" className="btn btn-sm btn-primary" onClick={addQuote}>Guardar cotización</button>
        {admin && (
          <div className="mt-4">
            <h2 className="h6">Cortes</h2>
            <p className="small">Si la reparación cuesta menos del primero, mirar reparar. Entre los dos, mirar antigüedad, estado y stock. Si pasa el segundo, mirar reemplazo.</p>
            <div className="d-flex gap-2 mb-2">
              <input className="form-control form-control-sm" value={rules.corte_reparar} onChange={(e) => setRules((c) => ({ ...c, corte_reparar: e.target.value }))} />
              <input className="form-control form-control-sm" value={rules.corte_reemplazar} onChange={(e) => setRules((c) => ({ ...c, corte_reemplazar: e.target.value }))} />
            </div>
            <button type="button" className="btn btn-sm btn-outline-primary" onClick={saveRules}>Guardar cortes</button>
            <h2 className="h6 mt-4">Decisión</h2>
            <select className="form-select form-select-sm mb-2" value={decision} onChange={(e) => setDecision(e.target.value)}>
              <option value="pendiente">Pendiente</option>
              <option value="reparar">Reparar</option>
              <option value="reemplazar">Reemplazar</option>
            </select>
            <textarea className="form-control form-control-sm mb-2" rows="2" value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} />
            <button type="button" className="btn btn-sm btn-outline-dark" onClick={saveChoice}>Anotar decisión</button>
            <p className="small mt-2">Esto no da de baja la máquina.</p>
          </div>
        )}
        {error && <div className="alert alert-danger mt-3">{error}</div>}
      </div>
    </div>
  );
}

export default GestionTecnica;
