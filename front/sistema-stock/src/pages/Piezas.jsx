import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Dashboard from "./Dashboard";
import { exportPieces, getItemById, getItemImageUrl, getPiecePlaces, getUnitImageUrl, listRepuestos, markRepuestoUsed, retirarItem, searchPieces, setUnitLabeled, sharePiecesCatalog } from "../api/items";
import { getCategories } from "../api/categories";
import { getObras } from "../api/obras";
import { getSheds } from "../api/sheds";
import ItemDetailModal from "../components/ItemDetailModal";
import ObraPicker from "../components/ObraPicker";
import PersonPicker from "../components/PersonPicker";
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

const RepuestosPanel = () => {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("disponible");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [usingId, setUsingId] = useState(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      listRepuestos(query, status)
        .then((res) => {
          if (!cancelled) setRows(Array.isArray(res?.data) ? res.data : []);
        })
        .catch((err) => {
          if (!cancelled) {
            setRows([]);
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
  }, [query, status, revision]);

  const markUsed = async (row) => {
    if (usingId) return;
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

  return (
    <>
      <div className="mb-3">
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
        <div className="mt-2" style={{ maxWidth: 240 }}>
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
      </div>
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {notice && <div className="alert alert-success py-2">{notice}</div>}
      {loading && <p className="text-secondary">Cargando…</p>}
      {!loading && rows.length === 0 && <p className="text-secondary">No hay repuestos con ese filtro.</p>}
      <div className="row g-3">
        {rows.map((row) => (
          <div className="col-12 col-md-6 col-xl-4" key={row.id}>
            <div className="border rounded p-3 h-100">
              <div className="d-flex justify-content-between gap-2">
                <div className="fw-semibold">{row.name}</div>
                <span className={`badge ${row.status === "disponible" ? "text-bg-success" : "text-bg-secondary"}`}>
                  {row.status === "disponible" ? "Disponible" : "Usado"}
                </span>
              </div>
              {row.part_number && <div className="small">Código {row.part_number}</div>}
              {row.quantity > 1 && <div className="small">Cantidad {row.quantity}</div>}
              <div className="small mt-1">
                Salió de {row.source_code || "una máquina"}
                {row.source_model ? ` (${row.source_model})` : ""}
              </div>
              {row.reason && <div className="small">Se tiró porque {row.reason}</div>}
              <div className="small">
                Entra en: {Array.isArray(row.modelos) && row.modelos.length ? row.modelos.join(", ") : "no se anotó ningún modelo"}
              </div>
              {row.status === "disponible" && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-dark mt-2"
                  disabled={usingId === row.id}
                  onClick={() => markUsed(row)}
                >
                  {usingId === row.id ? "Marcando…" : "Marcar usado"}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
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
  const filters = { broken, withoutImage, unlabeled, situation, obra, category, shedId, family: tab === "repuestos" ? "" : family };
  const filtering = Boolean(query.trim() || broken || withoutImage || unlabeled || situation || obra || category || shedId);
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
  }, [query, broken, withoutImage, unlabeled, situation, obra, category, shedId, tab]);

  useEffect(() => {
    if (tab === "repuestos") return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      searchPieces(query, { broken, withoutImage, unlabeled, situation, obra, category, shedId, family }, page, 20)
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
  }, [query, broken, withoutImage, unlabeled, situation, obra, category, shedId, family, revision, page, tab]);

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
                    <div className="app-muted small">{piece.place}</div>
                    {!quantityOnly && piece.item_name && (
                      <div className="app-muted small">{piece.item_name}</div>
                    )}
                  </div>
                </button>
                {!quantityOnly && (
                  <div className="card-footer bg-white border-0 pt-0">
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
          onClose={() => setDetail(null)}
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
