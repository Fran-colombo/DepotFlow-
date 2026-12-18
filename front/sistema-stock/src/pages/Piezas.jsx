import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Dashboard from "./Dashboard";
import { createRepuesto, exportPieces, getItemById, getItemImageUrl, getPiecePlaces, getUnitImageUrl, listRepuestos, markRepuestoUsed, retirarItem, searchPieces, setUnitLabeled, sharePiecesCatalog, updateRepuesto } from "../api/items";
import { getCategories } from "../api/categories";
import { getObras } from "../api/obras";
import { getSheds } from "../api/sheds";
import ItemDetailModal from "../components/ItemDetailModal";
import { pideFicha } from "../components/IdentidadHerramienta";
import ObraPicker from "../components/ObraPicker";
import PersonPicker from "../components/PersonPicker";
import { useConfirm } from "../components/ConfirmModal";
import { todayKey } from "../components/ViajeModal";

const SITUATIONS = [
  ["", "Todas"],
  ["en_deposito", "En depósito"],
  ["fuera", "Fuera del depósito"],
  ["en_obra", "En obra"],
  ["fuera_de_servicio", "Fuera de servicio"],
  ["usadas", "Usadas"],
  ["con_stock", "Con stock"],
  ["sin_stock", "Sin stock"],
];

const TABS = [
  ["maquinas", "Máquinas y herramientas"],
  ["productos", "Productos"],
  ["repuestos", "Repuestos"],
];

const blankSpare = () => ({
  name: "",
  part_number: "",
  quantity: "1",
  marca: "",
  modelos: "",
  observation: "",
  place: "",
  source_code: "",
  source_model: "",
});

const entraEnLabel = (marca, modelos) => {
  const list = Array.isArray(modelos) ? modelos.filter(Boolean) : [];
  const brand = (marca || "").trim();
  if (!list.length) return "Entra en: no se anotó ningún modelo";
  if (brand) return `Entra en ${brand}: ${list.join(", ")}`;
  return `Entra en: ${list.join(", ")}`;
};

const modelosText = (modelos) => (Array.isArray(modelos) ? modelos.join(", ") : "");

const RepuestoCard = ({ row, usingId, onUsed, onSaved }) => {
  const { ask, dialog } = useConfirm();
  const [name, setName] = useState(row.name || "");
  const [partNumber, setPartNumber] = useState(row.part_number || "");
  const [marca, setMarca] = useState(row.marca || "");
  const [modelos, setModelos] = useState(modelosText(row.modelos));
  const [place, setPlace] = useState(row.place || "");
  const [observation, setObservation] = useState(row.observation || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setName(row.name || "");
    setPartNumber(row.part_number || "");
    setMarca(row.marca || "");
    setModelos(modelosText(row.modelos));
    setPlace(row.place || "");
    setObservation(row.observation || "");
  }, [row.id, row.name, row.part_number, row.marca, row.modelos, row.place, row.observation]);

  const parsedModelos = modelos.split(",").map((entry) => entry.trim()).filter(Boolean);
  const dirty =
    name.trim() !== (row.name || "") ||
    partNumber.trim() !== (row.part_number || "") ||
    marca.trim() !== (row.marca || "") ||
    place.trim() !== (row.place || "") ||
    observation.trim() !== (row.observation || "") ||
    parsedModelos.join("|") !== (Array.isArray(row.modelos) ? row.modelos.join("|") : "");

  const save = async () => {
    if (saving) return;
    if (!name.trim()) {
      setError("El repuesto necesita un nombre");
      return;
    }
    const ok = await ask({
      title: "Guardar repuesto",
      message: `¿Guardar los cambios de "${name.trim()}"?`,
      confirmLabel: "Guardar",
    });
    if (!ok) return;
    setSaving(true);
    setError("");
    try {
      const saved = await updateRepuesto(row.id, {
        name: name.trim(),
        part_number: partNumber.trim(),
        marca: marca.trim(),
        modelos: parsedModelos,
        place: place.trim(),
        observation: observation.trim(),
      });
      onSaved(saved);
    } catch (err) {
      setError(err.message || "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="col-12 col-md-6 col-xl-4">
      {dialog}
      <div className="border rounded p-3 h-100">
        <div className="d-flex justify-content-between gap-2 mb-1">
          <div className="fw-semibold">{row.name}</div>
          <span className={`badge ${row.status === "disponible" ? "text-bg-success" : "text-bg-secondary"}`}>
            {row.status === "disponible" ? "Disponible" : "Usado"}
          </span>
        </div>
        {row.quantity > 1 && <div className="small">Cantidad {row.quantity}</div>}
        <div className="small mt-1">
          Salió de {row.source_code || "una máquina"}
          {row.source_model ? ` (${row.source_model})` : ""}
        </div>
        {row.reason && <div className="small">Se tiró porque {row.reason}</div>}
        <div className="small mb-2">{entraEnLabel(row.marca, row.modelos)}</div>
        <label className="form-label small mb-1" htmlFor={`spare-name-${row.id}`}>Qué es</label>
        <input
          id={`spare-name-${row.id}`}
          className="form-control form-control-sm"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label className="form-label small mb-1 mt-2" htmlFor={`spare-code-${row.id}`}>Código</label>
        <input
          id={`spare-code-${row.id}`}
          className="form-control form-control-sm"
          value={partNumber}
          onChange={(e) => setPartNumber(e.target.value)}
        />
        <label className="form-label small mb-1 mt-2" htmlFor={`spare-marca-${row.id}`}>Marca</label>
        <input
          id={`spare-marca-${row.id}`}
          className="form-control form-control-sm"
          value={marca}
          placeholder="Skil, Bosch, DeWalt…"
          onChange={(e) => setMarca(e.target.value)}
        />
        <label className="form-label small mb-1 mt-2" htmlFor={`spare-models-${row.id}`}>Entra en (modelos)</label>
        <input
          id={`spare-models-${row.id}`}
          className="form-control form-control-sm"
          value={modelos}
          placeholder="6055, 6060, 6460"
          onChange={(e) => setModelos(e.target.value)}
        />
        <div className="small text-secondary mt-1">{entraEnLabel(marca, parsedModelos)}</div>
        <label className="form-label small mb-1 mt-2" htmlFor={`spare-place-${row.id}`}>Dónde está</label>
        <input
          id={`spare-place-${row.id}`}
          className="form-control form-control-sm"
          value={place}
          placeholder="Por ejemplo, cajón del galpón"
          onChange={(e) => setPlace(e.target.value)}
        />
        <label className="form-label small mb-1 mt-2" htmlFor={`spare-note-${row.id}`}>Observación</label>
        <textarea
          id={`spare-note-${row.id}`}
          className="form-control form-control-sm"
          rows="2"
          value={observation}
          placeholder="Por ejemplo, en mal estado"
          onChange={(e) => setObservation(e.target.value)}
        />
        {error && <div className="text-danger small mt-1">{error}</div>}
        <div className="d-flex flex-wrap gap-2 mt-2">
          <button
            type="button"
            className="btn btn-sm btn-outline-primary"
            disabled={!dirty || saving}
            onClick={save}
          >
            {saving ? "Guardando…" : "Guardar"}
          </button>
          {row.status === "disponible" && (
            <button
              type="button"
              className="btn btn-sm btn-outline-dark"
              disabled={usingId === row.id}
              onClick={() => onUsed(row)}
            >
              {usingId === row.id ? "Marcando…" : "Marcar usado"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const SPARE_PAGE_SIZES = [6, 12, 24];

const RepuestosPanel = () => {
  const { ask, dialog } = useConfirm();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("disponible");
  const [marca, setMarca] = useState("");
  const [place, setPlace] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [pagination, setPagination] = useState({ totalPages: 1, totalRecords: 0 });
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [usingId, setUsingId] = useState(null);
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(blankSpare);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    setPage(1);
  }, [query, status, marca, place, pageSize]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      listRepuestos(query, status, { marca, place, page, pageSize })
        .then((res) => {
          if (cancelled) return;
          setRows(Array.isArray(res?.data) ? res.data : []);
          setPagination({
            totalPages: res?.pagination?.total_pages || 1,
            totalRecords: res?.pagination?.total_records || 0,
          });
          const serverPage = Number(res?.pagination?.page) || page;
          if (serverPage !== page) setPage(serverPage);
        })
        .catch((err) => {
          if (!cancelled) {
            setRows([]);
            setPagination({ totalPages: 1, totalRecords: 0 });
            setError(err.message || "No se pudieron cargar los repuestos");
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, status, marca, place, page, pageSize, revision]);

  const markUsed = async (row) => {
    if (usingId) return;
    const ok = await ask({
      title: "Marcar usado",
      message: `¿Marcar "${row.name}" como usado?`,
      confirmLabel: "Marcar usado",
      tone: "danger",
    });
    if (!ok) return;
    setUsingId(row.id);
    setError("");
    setNotice("");
    try {
      await markRepuestoUsed(row.id);
      setNotice(`${row.name} quedó usado.`);
      setRevision((value) => value + 1);
    } catch (err) {
      setError(err.message || "No se pudo marcar el repuesto");
    } finally {
      setUsingId(null);
    }
  };

  const setField = (key, value) => setDraft((current) => ({ ...current, [key]: value }));

  const saveNew = async (event) => {
    event.preventDefault();
    if (saving) return;
    if (!draft.name.trim()) {
      setError("El repuesto necesita un nombre");
      return;
    }
    const ok = await ask({
      title: "Guardar repuesto",
      message: `¿Agregar el repuesto "${draft.name.trim()}"?`,
      confirmLabel: "Guardar",
    });
    if (!ok) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await createRepuesto({
        name: draft.name.trim(),
        part_number: draft.part_number.trim(),
        quantity: parseInt(draft.quantity, 10) > 0 ? parseInt(draft.quantity, 10) : 1,
        marca: draft.marca.trim(),
        modelos: draft.modelos.split(",").map((entry) => entry.trim()).filter(Boolean),
        observation: draft.observation.trim(),
        place: draft.place.trim(),
        source_code: draft.source_code.trim(),
        source_model: draft.source_model.trim(),
      });
      setDraft(blankSpare());
      setAdding(false);
      setNotice("Se agregó el repuesto.");
      setRevision((value) => value + 1);
    } catch (err) {
      setError(err.message || "No se pudo agregar el repuesto");
    } finally {
      setSaving(false);
    }
  };

  const remember = (saved) => {
    setRows((current) => current.map((row) => (row.id === saved.id ? saved : row)));
    setNotice("Se guardó.");
  };

  return (
    <>
      {dialog}
      <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
        <p className="small text-secondary mb-0">Lo que se rescató, también si la máquina ya se tiró.</p>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => {
            setError("");
            setDraft(blankSpare());
            setAdding(true);
          }}
        >
          Agregar repuesto
        </button>
      </div>
      {adding && (
        <div
          className="modal show d-block fade"
          tabIndex="-1"
          style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1070 }}
          onClick={() => !saving && setAdding(false)}
        >
          <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable" onClick={(event) => event.stopPropagation()}>
            <form className="modal-content" onSubmit={saveNew}>
              <div className="modal-header">
                <h5 className="modal-title mb-0">Agregar repuesto</h5>
                <button type="button" className="btn-close" aria-label="Cerrar" disabled={saving} onClick={() => setAdding(false)} />
              </div>
              <div className="modal-body">
                <div className="row g-2">
                  <div className="col-12 col-md-6">
                    <label className="form-label" htmlFor="new-spare-name">Qué es</label>
                    <input
                      id="new-spare-name"
                      className="form-control"
                      value={draft.name}
                      placeholder="Inducido, switch, juego de carbones"
                      onChange={(e) => setField("name", e.target.value)}
                    />
                  </div>
                  <div className="col-8 col-md-4">
                    <label className="form-label" htmlFor="new-spare-code">Código de pieza</label>
                    <input
                      id="new-spare-code"
                      className="form-control"
                      value={draft.part_number}
                      onChange={(e) => setField("part_number", e.target.value)}
                    />
                  </div>
                  <div className="col-4 col-md-2">
                    <label className="form-label" htmlFor="new-spare-qty">Cantidad</label>
                    <input
                      id="new-spare-qty"
                      className="form-control"
                      inputMode="numeric"
                      value={draft.quantity}
                      onChange={(e) => setField("quantity", e.target.value)}
                    />
                  </div>
                  <div className="col-12 col-md-4">
                    <label className="form-label" htmlFor="new-spare-marca">Marca</label>
                    <input
                      id="new-spare-marca"
                      className="form-control"
                      placeholder="Skil, Bosch, DeWalt…"
                      value={draft.marca}
                      onChange={(e) => setField("marca", e.target.value)}
                    />
                  </div>
                  <div className="col-12 col-md-8">
                    <label className="form-label" htmlFor="new-spare-models">En qué modelos entra</label>
                    <input
                      id="new-spare-models"
                      className="form-control"
                      placeholder="Separados por coma. Por ejemplo 6055, 6060, 6460"
                      value={draft.modelos}
                      onChange={(e) => setField("modelos", e.target.value)}
                    />
                    <div className="form-text">
                      {entraEnLabel(
                        draft.marca,
                        draft.modelos.split(",").map((entry) => entry.trim()).filter(Boolean),
                      )}
                    </div>
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="form-label" htmlFor="new-spare-from">Salió de</label>
                    <input
                      id="new-spare-from"
                      className="form-control"
                      placeholder="Taladro percutor o el código tirado"
                      value={draft.source_code}
                      onChange={(e) => setField("source_code", e.target.value)}
                    />
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="form-label" htmlFor="new-spare-model">Modelo de esa máquina</label>
                    <input
                      id="new-spare-model"
                      className="form-control"
                      placeholder="Skil 6460"
                      value={draft.source_model}
                      onChange={(e) => setField("source_model", e.target.value)}
                    />
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="form-label" htmlFor="new-spare-place">Dónde está</label>
                    <input
                      id="new-spare-place"
                      className="form-control"
                      placeholder="Cajón, estante, galpón"
                      value={draft.place}
                      onChange={(e) => setField("place", e.target.value)}
                    />
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="form-label" htmlFor="new-spare-note">Observación</label>
                    <input
                      id="new-spare-note"
                      className="form-control"
                      placeholder="En mal estado"
                      value={draft.observation}
                      onChange={(e) => setField("observation", e.target.value)}
                    />
                  </div>
                </div>
                {error && <div className="alert alert-danger py-2 mt-3 mb-0">{error}</div>}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={() => setAdding(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? "Guardando…" : "Guardar repuesto"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <div className="mb-3">
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-6 col-xl-4">
            <label className="form-label" htmlFor="spare-filter">Buscar</label>
            <input
              id="spare-filter"
              className="form-control"
              placeholder="Nombre, código de pieza, modelo o máquina"
              value={query}
              onChange={(e) => {
                setError("");
                setNotice("");
                setQuery(e.target.value);
              }}
            />
          </div>
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label" htmlFor="spare-status">Estado</label>
            <select
              id="spare-status"
              className="form-select"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="disponible">Disponibles</option>
              <option value="usado">Usados</option>
              <option value="">Todos</option>
            </select>
          </div>
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label" htmlFor="spare-marca">Marca</label>
            <input
              id="spare-marca"
              className="form-control"
              placeholder="Skil, Bosch…"
              value={marca}
              onChange={(e) => setMarca(e.target.value)}
            />
          </div>
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label" htmlFor="spare-place">Dónde está</label>
            <input
              id="spare-place"
              className="form-control"
              placeholder="Oficina, cajón…"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            />
          </div>
          <div className="col-6 col-md-3 col-xl-2">
            <label className="form-label" htmlFor="spare-page-size">Por página</label>
            <select
              id="spare-page-size"
              className="form-select"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value) || 12)}
            >
              {SPARE_PAGE_SIZES.map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </div>
        </div>
      </div>
      {error && !adding && <div className="alert alert-danger py-2">{error}</div>}
      {notice && <div className="alert alert-success py-2">{notice}</div>}
      {loading && <p className="text-secondary">Cargando…</p>}
      {!loading && rows.length === 0 && <p className="text-secondary">No hay repuestos con ese filtro.</p>}
      {!loading && pagination.totalRecords > 0 && (
        <div className="app-muted small mb-2">
          {pagination.totalRecords} repuesto{pagination.totalRecords === 1 ? "" : "s"}
          {pagination.totalPages > 1 ? ` · página ${page} de ${pagination.totalPages}` : ""}
        </div>
      )}
      <div className="row g-3">
        {rows.map((row) => (
          <RepuestoCard
            key={row.id}
            row={row}
            usingId={usingId}
            onUsed={markUsed}
            onSaved={remember}
          />
        ))}
      </div>
      {!loading && pagination.totalRecords > 0 && (
        <div className="d-flex justify-content-between align-items-center mt-3 flex-wrap gap-2">
          <div className="app-muted">
            Mostrando {rows.length} de {pagination.totalRecords}
          </div>
          <div className="btn-group btn-group-sm">
            <button
              type="button"
              className="btn btn-outline-secondary"
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              Anterior
            </button>
            <button type="button" className="btn btn-light border" disabled>
              {page} / {pagination.totalPages}
            </button>
            <button
              type="button"
              className="btn btn-outline-secondary"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              Siguiente
            </button>
          </div>
        </div>
      )}
    </>
  );
};

const chosenSnapshot = (piece) => ({
  id: piece.id,
  code: piece.code,
  name: piece.name || "",
  item_id: piece.item_id,
  status: piece.status,
  quantity: Math.max(1, Number(piece.available != null ? piece.available : piece.quantity) || 1),
  reserved: Math.max(0, Number(piece.reserved) || 0),
});

const Piezas = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = TABS.some(([value]) => value === searchParams.get("tab")) ? searchParams.get("tab") : "maquinas";
  const family = tab === "productos" ? "productos" : "maquinas";
  const [query, setQuery] = useState("");
  const [broken, setBroken] = useState(false);
  const [withoutImage, setWithoutImage] = useState(false);
  const [unlabeled, setUnlabeled] = useState(false);
  const [identityPending, setIdentityPending] = useState(false);
  const [situation, setSituation] = useState("");
  const [obra, setObra] = useState("");
  const [category, setCategory] = useState("");
  const [shedId, setShedId] = useState("");
  const [places, setPlaces] = useState([]);
  const [categories, setCategories] = useState([]);
  const [sheds, setSheds] = useState([]);
  const [obras, setObras] = useState([]);
  const [revision, setRevision] = useState(0);
  const [pieces, setPieces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [retiring, setRetiring] = useState(false);
  const [retireOpen, setRetireOpen] = useState(false);
  const [retirePlace, setRetirePlace] = useState("");
  const [retirePerson, setRetirePerson] = useState("");
  const [retireOccurredAt, setRetireOccurredAt] = useState(() => todayKey());
  const [retireError, setRetireError] = useState("");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ totalPages: 1, totalRecords: 0 });
  const filters = { broken, withoutImage, unlabeled, identityPending, situation, obra, category, shedId, family: tab === "repuestos" ? "" : family };
  const filtering = Boolean(query.trim() || broken || withoutImage || unlabeled || identityPending || situation || obra || category || shedId);
  const visibleCategories = categories.filter((row) => (
    tab === "productos" ? Boolean(row.is_consumable) : !row.is_consumable
  ));
  const canExport = filtering;
  const retireable = useMemo(
    () => chosen.filter((piece) => piece.status === "en_stock" && piece.item_id),
    [chosen],
  );
  const skippedRetire = chosen.length - retireable.length;

  useEffect(() => {
    getPiecePlaces()
      .then((res) => setPlaces(Array.isArray(res?.data) ? res.data : []))
      .catch(() => setPlaces([]));
    getCategories()
      .then((data) => setCategories(Array.isArray(data) ? data : []))
      .catch(() => setCategories([]));
    getSheds()
      .then((data) => setSheds(Array.isArray(data) ? data : []))
      .catch(() => setSheds([]));
    getObras()
      .then((data) => setObras(Array.isArray(data) ? data : []))
      .catch(() => setObras([]));
  }, []);

  const download = async () => {
    if (!canExport || exporting) return;
    setExporting(true);
    setError("");
    setNotice("");
    try {
      await exportPieces(query, filters);
    } catch (err) {
      setError(err.message || "No se pudo exportar");
    } finally {
      setExporting(false);
    }
  };

  const chosenIds = new Set(chosen.map((piece) => piece.id));

  const isCodedPiece = (piece) => piece?.kind !== "item" && piece?.id != null;

  const togglePiece = (piece) => {
    if (!isCodedPiece(piece)) return;
    setChosen((current) => {
      if (current.some((row) => row.id === piece.id)) {
        return current.filter((row) => row.id !== piece.id);
      }
      return [...current, chosenSnapshot(piece)];
    });
  };

  const addVisible = () => {
    setChosen((current) => {
      const seen = new Set(current.map((piece) => piece.id));
      const next = [...current];
      pieces.forEach((piece) => {
        if (!isCodedPiece(piece) || seen.has(piece.id)) return;
        seen.add(piece.id);
        next.push(chosenSnapshot(piece));
      });
      return next;
    });
  };

  const share = async () => {
    if (!chosen.length || sharing) return;
    setSharing(true);
    setError("");
    setNotice("");
    try {
      await sharePiecesCatalog(chosen.map((piece) => piece.id));
    } catch (err) {
      setError(err.message || "No se pudo compartir");
    } finally {
      setSharing(false);
    }
  };

  const openRetire = () => {
    if (!retireable.length || retiring) return;
    setRetireError("");
    setRetirePlace("");
    setRetirePerson("");
    setRetireOccurredAt(todayKey());
    setRetireOpen(true);
  };

  const closeRetire = () => {
    if (retiring) return;
    setRetireOpen(false);
    setRetireError("");
  };

  const applyRetire = async () => {
    if (!retireable.length || retiring) return;
    const who = retirePerson.trim();
    const place = retirePlace.trim();
    if (!place) {
      setRetireError("Elegí la obra");
      return;
    }
    if (!who) {
      setRetireError("Indicá quién lo retira");
      return;
    }
    setRetiring(true);
    setRetireError("");
    setError("");
    setNotice("");
    const failed = [];
    const doneIds = [];
    for (const piece of retireable) {
      try {
        await retirarItem({
          itemId: piece.item_id,
          amount: piece.available != null ? piece.available : (piece.quantity || 1),
          place,
          personWhoTook: who,
          codes: [piece.code],
          occurredAt: retireOccurredAt || todayKey(),
        });
        doneIds.push(piece.id);
      } catch (err) {
        failed.push(`${piece.code}: ${err.message || "no se pudo"}`);
      }
    }
    setRetiring(false);
    if (doneIds.length > 0) {
      const done = new Set(doneIds);
      setChosen((current) => current.filter((piece) => !done.has(piece.id)));
      setRevision((value) => value + 1);
    }
    if (failed.length === 0) {
      setRetireOpen(false);
      setNotice(doneIds.length === 1 ? "Se retiró." : `Se retiraron ${doneIds.length}.`);
      return;
    }
    if (doneIds.length > 0) {
      setRetireError(`Se retiraron ${doneIds.length}. No se pudo: ${failed.join(" · ")}`);
      return;
    }
    setRetireError(`No se pudo: ${failed.join(" · ")}`);
  };

  useEffect(() => {
    setPage(1);
  }, [query, broken, withoutImage, unlabeled, identityPending, situation, obra, category, shedId, tab]);

  useEffect(() => {
    if (tab === "repuestos") return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      searchPieces(query, { broken, withoutImage, unlabeled, identityPending, situation, obra, category, shedId, family }, page, 20)
        .then((res) => {
          if (!cancelled) {
            setPieces(Array.isArray(res?.data) ? res.data : []);
            setPagination({
              totalPages: res?.pagination?.total_pages || 1,
              totalRecords: res?.pagination?.total_records || 0,
            });
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setPieces([]);
            setError(err.message || "No se pudieron cargar las piezas");
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, broken, withoutImage, unlabeled, identityPending, situation, obra, category, shedId, family, revision, page, tab]);

  const openTab = (next) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    setSearchParams(params, { replace: true });
    setCategory("");
    setPage(1);
    setError("");
    setNotice("");
  };

  const openPiece = async (piece) => {
    setError("");
    setNotice("");
    try {
      const res = await getItemById(piece.item_id);
      setDetail({ item: res.item, code: piece.code });
    } catch (err) {
      setError(err.message || "No se pudo abrir la pieza");
    }
  };

  const linkedItem = searchParams.get("item");
  const linkedCode = searchParams.get("code") || "";

  useEffect(() => {
    if (!linkedItem) return undefined;
    let cancelled = false;
    getItemById(linkedItem)
      .then((res) => {
        if (!cancelled && res?.item) setDetail({ item: res.item, code: linkedCode });
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "No se pudo abrir la pieza");
      });
    return () => {
      cancelled = true;
    };
  }, [linkedItem, linkedCode]);

  const closeDetail = () => {
    setDetail(null);
    if (!searchParams.get("item")) return;
    const params = new URLSearchParams(searchParams);
    params.delete("item");
    params.delete("code");
    setSearchParams(params, { replace: true });
  };

  const clearError = () => {
    setError("");
    setNotice("");
  };

  return (
    <Dashboard title="Piezas">
      <div className="d-flex flex-wrap gap-2 mb-3">
        {TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`btn btn-sm ${tab === value ? "btn-primary" : "btn-outline-primary"}`}
            onClick={() => openTab(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "repuestos" ? <RepuestosPanel /> : (
      <>
      <div className="mb-4">
        <label className="form-label" htmlFor="piece-filter">Buscar</label>
        <input
          id="piece-filter"
          className="form-control"
          placeholder="Código, nombre, parecido o sinónimo"
          value={query}
          onChange={(e) => {
            clearError();
            setQuery(e.target.value);
          }}
        />
        <div className="row g-2 mt-2">
          <div className="col-12 col-sm-6 col-lg-3">
            <label className="form-label" htmlFor="pieces-situation">Situación</label>
            <select
              id="pieces-situation"
              className="form-select"
              value={situation}
              onChange={(e) => {
                clearError();
                setSituation(e.target.value);
              }}
            >
              {SITUATIONS.map(([value, label]) => (
                <option key={value || "todas"} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div className="col-12 col-sm-6 col-lg-3">
            <label className="form-label" htmlFor="pieces-obra">Obra</label>
            <select
              id="pieces-obra"
              className="form-select"
              value={obra}
              onChange={(e) => {
                clearError();
                setObra(e.target.value);
              }}
            >
              <option value="">Todas</option>
              {places.map((place) => (
                <option key={place.name} value={place.name}>{place.name}</option>
              ))}
            </select>
          </div>
          <div className="col-12 col-sm-6 col-lg-3">
            <label className="form-label" htmlFor="pieces-category">Categoría</label>
            <select
              id="pieces-category"
              className="form-select"
              value={category}
              onChange={(e) => {
                clearError();
                setCategory(e.target.value);
              }}
            >
              <option value="">Todas</option>
              {visibleCategories.map((row) => (
                <option key={row.id} value={row.name}>{row.label || row.name}</option>
              ))}
            </select>
          </div>
          <div className="col-12 col-sm-6 col-lg-3">
            <label className="form-label" htmlFor="pieces-shed">Depósito</label>
            <select
              id="pieces-shed"
              className="form-select"
              value={shedId}
              onChange={(e) => {
                clearError();
                setShedId(e.target.value);
              }}
            >
              <option value="">Todos</option>
              {sheds.map((shed) => (
                <option key={shed.id} value={shed.id}>{shed.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="d-flex flex-wrap gap-3 mt-3 align-items-center">
          <div className="form-check mb-0">
            <input
              className="form-check-input"
              type="checkbox"
              id="pieces-broken"
              checked={broken}
              onChange={(e) => {
                clearError();
                setBroken(e.target.checked);
              }}
            />
            <label className="form-check-label" htmlFor="pieces-broken">Rotas</label>
          </div>
          <div className="form-check mb-0">
            <input
              className="form-check-input"
              type="checkbox"
              id="pieces-no-photo"
              checked={withoutImage}
              onChange={(e) => {
                clearError();
                setWithoutImage(e.target.checked);
              }}
            />
            <label className="form-check-label" htmlFor="pieces-no-photo">Sin foto</label>
          </div>
          <div className="form-check mb-0">
            <input
              className="form-check-input"
              type="checkbox"
              id="pieces-unlabeled"
              checked={unlabeled}
              onChange={(e) => {
                clearError();
                setUnlabeled(e.target.checked);
              }}
            />
            <label className="form-check-label" htmlFor="pieces-unlabeled">Sin etiquetar</label>
          </div>
          <div className="form-check mb-0">
            <input
              className="form-check-input"
              type="checkbox"
              id="pieces-identity-pending"
              checked={identityPending}
              onChange={(e) => {
                clearError();
                setIdentityPending(e.target.checked);
              }}
            />
            <label className="form-check-label" htmlFor="pieces-identity-pending">Identidad pendiente</label>
          </div>
          <button
            type="button"
            className="btn btn-outline-primary btn-sm"
            disabled={!canExport || exporting}
            onClick={download}
          >
            {exporting ? "Exportando…" : "Exportar"}
          </button>
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm"
            disabled={pieces.filter(isCodedPiece).length === 0}
            onClick={addVisible}
          >
            Agregar estas
          </button>
        </div>
        {!canExport && (
          <div className="form-text">Para exportar la planilla, buscá o elegí un filtro.</div>
        )}
        {chosen.length > 0 && (
          <div className="border rounded p-2 mt-3">
            <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
              <span className="fw-semibold">{chosen.length} elegida{chosen.length === 1 ? "" : "s"}</span>
              <button
                type="button"
                className="btn btn-sm btn-success"
                disabled={sharing || retiring || retireable.length === 0}
                onClick={openRetire}
              >
                Retirar{retireable.length > 0 ? ` (${retireable.length})` : ""}
              </button>
              <button type="button" className="btn btn-sm btn-primary" disabled={sharing || retiring} onClick={share}>
                {sharing ? "Armando…" : "Compartir"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                disabled={sharing || retiring}
                onClick={() => setChosen([])}
              >
                Vaciar
              </button>
            </div>
            {skippedRetire > 0 && (
              <div className="form-text mb-2">
                Solo se pueden retirar las que están en depósito ({retireable.length} de {chosen.length}).
              </div>
            )}
            <div className="d-flex flex-wrap gap-1" style={{ maxHeight: "7rem", overflowY: "auto" }}>
              {chosen.map((piece) => (
                <button
                  key={piece.id}
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={sharing || retiring}
                  onClick={() => togglePiece(piece)}
                >
                  {piece.code} ×
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {error && <div className="alert alert-danger">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {loading ? (
        <p className="app-muted mb-0">Cargando…</p>
      ) : pieces.length === 0 ? (
        <p className="app-muted mb-0">
          {filtering
            ? "No hay piezas con código con eso."
            : "No hay piezas con código."}
        </p>
      ) : (
        <div className="row g-3">
          {pieces.map((piece) => {
            const quantityOnly = piece.kind === "item";
            const imageUrl = quantityOnly
              ? getItemImageUrl({
                  id: piece.item_id,
                  has_image: piece.has_image,
                  image_filename: piece.image_filename,
                })
              : getUnitImageUrl(piece);
            const cardKey = quantityOnly ? `item-${piece.item_id}` : piece.id;
            return (
              <div className="col-12 col-sm-6 col-lg-4 col-xl-3" key={cardKey}>
                <div className="card h-100 border shadow-sm position-relative">
                  {!quantityOnly && (
                    <div className="position-absolute top-0 start-0 p-2" style={{ zIndex: 2 }}>
                      <input
                        type="checkbox"
                        className="form-check-input"
                        checked={chosenIds.has(piece.id)}
                        aria-label={`Elegir ${piece.code}`}
                        onChange={() => togglePiece(piece)}
                      />
                    </div>
                  )}
                <button
                  type="button"
                  className="btn p-0 h-100 w-100 text-start border-0"
                  onClick={() => openPiece(piece)}
                >
                  <div
                    className="position-relative d-flex align-items-center justify-content-center"
                    style={{ height: 200, background: "#f4f6f8" }}
                  >
                    {imageUrl ? (
                      <img
                        src={imageUrl}
                        alt={piece.code || piece.name}
                        style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                      />
                    ) : (
                      <i className="bi bi-image text-secondary fs-3"></i>
                    )}
                    {piece.photo_count > 1 && (
                      <span className="badge bg-dark position-absolute bottom-0 end-0 m-2">
                        {piece.photo_count} fotos
                      </span>
                    )}
                  </div>
                  <div className="card-body">
                    <div className="fw-bold">{quantityOnly ? piece.name : piece.code}</div>
                    {!quantityOnly && piece.name && <div>{piece.name}</div>}
                    {quantityOnly && (
                      <div className="small">
                        Por cantidad · {piece.available ?? piece.quantity ?? 0} en depósito
                        {Number(piece.reserved || 0) > 0 ? ` · ${piece.reserved} preparados` : ""}
                      </div>
                    )}
                    {piece.is_broken && <div className="small text-danger">Rota</div>}
                    {!quantityOnly && !piece.labeled && <div className="small">Sin etiqueta</div>}
                    {!quantityOnly && piece.identity_pending && pideFicha(piece) && (
                      <div className="small text-warning-emphasis">Identidad pendiente</div>
                    )}
                    <div className="app-muted small">{piece.place}</div>
                    {!quantityOnly && piece.item_name && (
                      <div className="app-muted small">{piece.item_name}</div>
                    )}
                  </div>
                </button>
                {!quantityOnly && (
                  <div className="card-footer bg-white border-0 pt-0 d-flex flex-column align-items-start">
                    {tab === "maquinas" && piece.is_repairable && (
                      <Link to={`/piezas/${piece.id}/tecnica`} className="btn btn-sm btn-outline-primary mb-2">
                        Gestión técnica
                      </Link>
                    )}
                    <label className="form-check mb-0">
                      <input
                        type="checkbox"
                        className="form-check-input"
                        checked={Boolean(piece.labeled)}
                        onChange={async (event) => {
                          const next = event.target.checked;
                          clearError();
                          try {
                            await setUnitLabeled(piece.id, next);
                            setPieces((current) => (
                              unlabeled && next
                                ? current.filter((row) => row.id !== piece.id)
                                : current.map((row) => (row.id === piece.id ? { ...row, labeled: next } : row))
                            ));
                          } catch (err) {
                            setError(err.message || "No se pudo marcar la etiqueta");
                          }
                        }}
                      />
                      <span className="form-check-label">Etiquetada</span>
                    </label>
                  </div>
                )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {pieces.length > 0 && pagination.totalPages > 1 && (
        <div className="d-flex justify-content-between align-items-center mt-3">
          <div className="app-muted">{pagination.totalRecords} piezas</div>
          <div className="btn-group btn-group-sm">
            <button
              type="button"
              className="btn btn-outline-secondary"
              disabled={page <= 1}
              onClick={() => setPage((value) => value - 1)}
            >
              Anterior
            </button>
            <button type="button" className="btn btn-light border" disabled>
              {page} / {pagination.totalPages}
            </button>
            <button
              type="button"
              className="btn btn-outline-secondary"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              Siguiente
            </button>
          </div>
        </div>
      )}
      </>
      )}

      {detail?.item && (
        <ItemDetailModal
          item={detail.item}
          isOpen
          focusCode={detail.code}
          onClose={closeDetail}
          onChanged={() => setRevision((value) => value + 1)}
        />
      )}

      {retireOpen && (
        <div
          className="modal show d-block fade"
          tabIndex="-1"
          style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1070 }}
          onClick={closeRetire}
        >
          <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable" onClick={(event) => event.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">Retirar {retireable.length} pieza{retireable.length === 1 ? "" : "s"}</h5>
                <button type="button" className="btn-close" disabled={retiring} onClick={closeRetire} aria-label="Cerrar" />
              </div>
              <div className="modal-body">
                <div className="d-flex flex-wrap gap-1 mb-3" style={{ maxHeight: "6rem", overflowY: "auto" }}>
                  {retireable.map((piece) => (
                    <span key={piece.id} className="badge text-bg-light border">{piece.code}</span>
                  ))}
                </div>
                {skippedRetire > 0 && (
                  <p className="text-secondary small">
                    {skippedRetire} elegida{skippedRetire === 1 ? "" : "s"} no está{skippedRetire === 1 ? "" : "n"} en depósito y no se retira{skippedRetire === 1 ? "" : "n"}.
                  </p>
                )}
                <div className="mb-3">
                  <label className="form-label">Obra</label>
                  <ObraPicker obras={obras} value={retirePlace} onChange={setRetirePlace} />
                </div>
                <div className="mb-3">
                  <label className="form-label">Quién lo retira</label>
                  <PersonPicker value={retirePerson} onChange={setRetirePerson} disabled={retiring} />
                </div>
                <div className="mb-0">
                  <label className="form-label" htmlFor="pieces-retire-day">Día</label>
                  <input
                    id="pieces-retire-day"
                    type="date"
                    className="form-control"
                    value={retireOccurredAt || todayKey()}
                    max={todayKey()}
                    disabled={retiring}
                    onChange={(e) => setRetireOccurredAt(e.target.value || todayKey())}
                  />
                </div>
                {retireError && <div className="alert alert-danger mt-3 mb-0">{retireError}</div>}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-secondary" disabled={retiring} onClick={closeRetire}>
                  Cancelar
                </button>
                <button type="button" className="btn btn-success" disabled={retiring} onClick={applyRetire}>
                  {retiring ? "Retirando…" : "Confirmar"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </Dashboard>
  );
};

export default Piezas;
