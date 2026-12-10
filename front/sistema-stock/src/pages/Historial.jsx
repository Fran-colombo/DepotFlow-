import { Fragment, useEffect, useState } from "react";
import Dashboard from "./Dashboard";
import { getItems, getFilteredHistorial, getItemImageUrl, getUnitImageUrl } from "../api/items"
import PackingSlipModal from "../components/CrearRemito";
import ViajeModal from "../components/ViajeModal";
import {getSheds} from "../api/sheds"
const Historial = () => {
  const [historial, setHistorial] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sheds, setSheds] = useState([]);
  const [products, setProducts] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 10,
    totalRecords: 0,
    totalPages: 1
  });
  const [showRemitoModal, setShowRemitoModal] = useState(false);
  const [viajeModal, setViajeModal] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [productQuery, setProductQuery] = useState("");
  const [productsOpen, setProductsOpen] = useState(false);
  const monthStart = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
  };
  const todayKey = () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  };
  const [filters, setFilters] = useState({
    itemName: "",
    userName: "",
    place: "",
    category: "",
    shed: "",
    action: "",
    dateFrom: monthStart(),
    dateTo: todayKey(),
    itemIds: [],
    showAll: false,
    includeHidden: false,
  });


useEffect(() => {
  const loadSheds = async () => {
    try {
      const data = await getSheds();
      setSheds(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Error al cargar sheds:", err);
      setError("Error al cargar los depósitos");
    }
  };
  
  loadSheds();
}, []);

useEffect(() => {
  const term = productQuery.trim();
  if (!term) {
    setProducts([]);
    return;
  }
  const timer = setTimeout(() => {
    getItems({ name: term }, 1, 40)
      .then((res) => {
        const list = (res.data || [])
          .map((item) => ({ id: item.id, name: item.name || "" }))
          .sort((a, b) => a.name.localeCompare(b.name, "es"));
        setProducts(list);
      })
      .catch(() => setProducts([]));
  }, 250);
  return () => clearTimeout(timer);
}, [productQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchHistorial();
    }, 500);

    return () => clearTimeout(timer);
  }, [filters, pagination.page, pagination.pageSize]);

  const fetchHistorial = async () => {
    try {
      setLoading(true);
      const response = await getFilteredHistorial(
        {
          ...filters,
          shedId: filters.shed
        },
        pagination.page,
        pagination.pageSize
      );
      
      setHistorial(response.data);
      setPagination({
        ...pagination,
        totalRecords: response.pagination.total_records,
        totalPages: response.pagination.total_pages
      });
      setError("");
    } catch (err) {
      setError(err.message);
      setHistorial([]);
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (dateString) => {
    const options = { 
      year: 'numeric', 
      month: 'short', 
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    };
    return new Date(dateString).toLocaleDateString('es-ES', options);
  };

  const getActionColor = (action) => {
    switch(action) {
      case 'retiro': return 'bg-danger text-white';
      case 'devolucion': return 'bg-success text-white';
      case 'traslado': return 'bg-info text-white';
      case 'carga': return 'bg-primary text-white';
      case 'descarte': return 'bg-dark text-white';
      case 'no_volvio': return 'bg-secondary text-white';
      case 'uso_galpon': return 'bg-secondary text-white';
      case 'transformacion': return 'bg-primary text-white';
      default: return 'bg-secondary text-white';
    }
  };

  const getActionLabel = (action) => {
    if (action === 'retiro') return 'Retiro';
    if (action === 'traslado') return 'Traslado';
    if (action === 'carga') return 'Carga';
    if (action === 'devolucion') return 'Devolución';
    if (action === 'descarte') return 'Tirado';
    if (action === 'no_volvio') return 'No volvió';
    if (action === 'uso_galpon') return 'Usado en el galpón';
    if (action === 'transformacion') return 'Transformado';
    return action || '—';
  };

  const getStatusBadge = (registro) => {
    if (registro.action === 'carga') {
      const qty = Number(registro.amountRetired);
      if (qty < 0) {
        return { className: 'bg-warning text-dark', label: 'Ajuste de stock' };
      }
      return { className: 'bg-primary text-white', label: 'Ingresado' };
    }
    if (registro.action === 'traslado') {
      return { className: 'bg-info text-white', label: 'Trasladado' };
    }
    if (registro.action === 'devolucion') {
      return { className: 'bg-success text-white', label: 'Devuelto' };
    }
    if (registro.action === 'descarte') {
      return { className: 'bg-dark text-white', label: 'Tirado' };
    }
    if (registro.action === 'no_volvio') {
      return { className: 'bg-secondary text-white', label: 'No volvió' };
    }
    if (registro.action === 'uso_galpon') {
      return { className: 'bg-secondary text-white', label: 'Usado' };
    }
    if (registro.action === 'transformacion') {
      return { className: 'bg-primary text-white', label: 'Transformado' };
    }
    if (
      registro.action === 'retiro'
      && registro.turnback
      && (registro.amountNotReturned == null || !registro.turnbackDate)
    ) {
      return { className: 'bg-secondary text-white', label: 'Usado' };
    }
    if (registro.turnback) {
      return { className: 'bg-success text-white', label: 'Devuelto' };
    }
    return { className: 'bg-warning text-dark', label: 'Pendiente' };
  };

  const handleFilterChange = (e) => {
    const { name, value } = e.target;
    setFilters(prev => ({ ...prev, [name]: value }));
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const toggleProduct = (itemId) => {
    setFilters(prev => {
      const selected = prev.itemIds.includes(itemId);
      const itemIds = selected
        ? prev.itemIds.filter((id) => id !== itemId)
        : [...prev.itemIds, itemId];
      return { ...prev, itemIds };
    });
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const clearFilters = () => {
    setProductQuery("");
    setProductsOpen(false);
    setFilters({
      itemName: "",
      userName: "",
      place: "",
      category: "",
      shed: "",
      action: "",
      dateFrom: monthStart(),
      dateTo: todayKey(),
      itemIds: [],
      showAll: false,
      includeHidden: false,
    });
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const handlePageChange = (newPage) => {
    setPagination(prev => ({ ...prev, page: newPage }));
  };

  const renderRegistro = (registro) => (
    <tr key={`${registro.id}-${registro.itemName}`} className="text-center">
      <td className="fw-medium">
        <div>{registro.itemName}</div>
        {registro.image && (
          <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setPhoto(registro.image)}>
            Ver imagen
          </button>
        )}
        {registro.pieces?.length > 1 && (
          <div className="small text-secondary fw-normal">
            {registro.pieces.map((piece) => (
              piece.name ? `${piece.code} · ${piece.name}` : piece.code
            )).join(", ")}
          </div>
        )}
      </td>
      <td>{registro.itemCategory || 'N/A'}</td>
      <td>{registro.userName}</td>
      <td>{registro.personWhoTook || registro.userName}</td>
      <td>
        <span className={`badge ${getActionColor(registro.action)}`}>
          {getActionLabel(registro.action)}
        </span>
      </td>
      <td>{registro.amountRetired || registro.amountNotReturned || '0'}</td>
      <td>
        <div>{registro.place || 'N/A'}</div>
        {registro.note && (
          <div className="small text-secondary fw-normal">{registro.note}</div>
        )}
      </td>
      <td>{registro.shed_name || 'N/A'}</td>
      <td>{formatDate(registro.date)}</td>
      <td>
        {(() => {
          const status = getStatusBadge(registro);
          return (
            <span className={`badge ${status.className}`}>
              {status.label}
            </span>
          );
        })()}
      </td>
    </tr>
  );

  const bundles = [];
  historial.forEach((registro) => {
    const grouped = registro.viajeId && Number(registro.viajeSize) > 1;
    const last = bundles[bundles.length - 1];
    if (grouped && last?.kind === "viaje" && last.viajeId === registro.viajeId) {
      last.rows.push(registro);
      return;
    }
    if (grouped) {
      bundles.push({ kind: "viaje", viajeId: registro.viajeId, rows: [registro] });
      return;
    }
    bundles.push({ kind: "solo", rows: [registro] });
  });

  return (
    <Dashboard title="Historial de retiros/devoluciones">
      <div className="card mb-4">
        <div className="card-body">
          <h3 className="h5 fw-bold mb-3">Filtrar Historial</h3>
          <div className="row g-3">
            <div className="col-md-3">
              <label className="form-label">Nombre de elemento:</label>
              <input
                type="text"
                name="itemName"
                value={filters.itemName}
                onChange={handleFilterChange}
                className="form-control"
                placeholder="Buscar por nombre..."
              />
            </div>
            
            <div className="col-md-3">
              <label className="form-label">Usuario que cargó el movimiento:</label>
              <input
                type="text"
                name="userName"
                value={filters.userName}
                onChange={handleFilterChange}
                className="form-control"
                placeholder="Buscar por usuario..."
              />
            </div>
            
            <div className="col-md-3">
              <label className="form-label">Lugar al que fue/Lugar del que volvió:</label>
              <input
                type="text"
                name="place"
                value={filters.place}
                onChange={handleFilterChange}
                className="form-control"
                placeholder="Buscar por lugar..."
              />
            </div>

            <div className="col-md-3">
              <label className="form-label">Categoría:</label>
              <input
                type="text"
                name="category"
                value={filters.category}
                onChange={handleFilterChange}
                className="form-control"
                placeholder="Buscar por categoría..."
              />
            </div>

            <div className="col-md-3">
              <label className="form-label">Depósito:</label>
              <select
                name="shed"
                value={filters.shed}
                onChange={handleFilterChange}
                className="form-select"
              >
                <option value="">Todos</option>
                {sheds.map((shed) => (
                  <option key={shed.id} value={shed.id}>
                    {shed.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="col-md-3">
              <label className="form-label">Acción: </label>
              <select
                name="action"
                value={filters.action}
                onChange={handleFilterChange}
                className="form-select"
              >
                <option value="">Todas</option>
                <option value="retiro">Retiros</option>
                <option value="devolucion">Devoluciones</option>
                <option value="traslado">Traslados</option>
                <option value="carga">Cargas</option>
                <option value="descarte">Tirado</option>
                <option value="no_volvio">No volvió</option>
                <option value="uso_galpon">Usado en el galpón</option>
                <option value="transformacion">Transformado</option>
              </select>
            </div>

            <div className="col-md-6">
              <label className="form-label">Subcategorías</label>
              <button
                type="button"
                className="form-select text-start"
                onClick={() => setProductsOpen((open) => !open)}
              >
                {filters.itemIds.length === 0
                  ? "Todas"
                  : `${filters.itemIds.length} elegida${filters.itemIds.length === 1 ? "" : "s"}`}
              </button>
              {filters.itemIds.length > 0 && (
                <div className="d-flex flex-wrap gap-1 mt-2">
                  {filters.itemIds.map((id) => {
                    const product = products.find((row) => row.id === id);
                    if (!product) return null;
                    return (
                      <button
                        type="button"
                        key={id}
                        className="btn btn-sm btn-outline-secondary"
                        onClick={() => toggleProduct(id)}
                      >
                        {product.name} ×
                      </button>
                    );
                  })}
                </div>
              )}
              {productsOpen && (
                <div className="mt-2">
                  <input
                    type="text"
                    className="form-control mb-2"
                    value={productQuery}
                    onChange={(e) => setProductQuery(e.target.value)}
                    placeholder="Buscar subcategoría..."
                  />
                  <div className="border rounded bg-white" style={{ maxHeight: 180, overflowY: "auto" }}>
                    {products.filter((product) => {
                      const term = productQuery.trim().toLowerCase();
                      return !term || product.name.toLowerCase().includes(term);
                    }).length === 0 ? (
                      <div className="text-secondary small p-2">Ninguna subcategoría con ese nombre.</div>
                    ) : (
                      products
                        .filter((product) => {
                          const term = productQuery.trim().toLowerCase();
                          return !term || product.name.toLowerCase().includes(term);
                        })
                        .map((product) => (
                          <label key={product.id} className="d-flex align-items-center gap-2 px-2 py-1 mb-0 border-bottom">
                            <input
                              type="checkbox"
                              className="form-check-input m-0"
                              checked={filters.itemIds.includes(product.id)}
                              onChange={() => toggleProduct(product.id)}
                            />
                            <span>{product.name}</span>
                          </label>
                        ))
                    )}
                  </div>
                  <div className="form-text">Sin elección se ven todas.</div>
                </div>
              )}
            </div>

            <div className="col-md-3">
              <label className="form-label">Desde</label>
              <input
                type="date"
                name="dateFrom"
                value={filters.dateFrom}
                onChange={handleFilterChange}
                className="form-control"
                disabled={filters.showAll}
              />
            </div>

            <div className="col-md-3">
              <label className="form-label">Hasta</label>
              <input
                type="date"
                name="dateTo"
                value={filters.dateTo}
                onChange={handleFilterChange}
                className="form-control"
                disabled={filters.showAll}
              />
            </div>

            <div className="col-md-3 d-flex align-items-end">
              <div className="form-check">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="showAllCheckbox"
                  checked={filters.showAll}
                  onChange={(e) => {
                    setFilters({
                      ...filters,
                      showAll: e.target.checked
                    });
                    setPagination(prev => ({ ...prev, page: 1 }));
                  }}
                />
                <label className="form-check-label" htmlFor="showAllCheckbox">
                  Mostrar todo el historial
                </label>
              </div>
            </div>

            <div className="col-md-3 d-flex align-items-end">
              <div className="form-check">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="includeHiddenCheckbox"
                  checked={filters.includeHidden || filters.showAll}
                  disabled={filters.showAll}
                  onChange={(e) => {
                    setFilters({
                      ...filters,
                      includeHidden: e.target.checked
                    });
                    setPagination(prev => ({ ...prev, page: 1 }));
                  }}
                />
                <label className="form-check-label" htmlFor="includeHiddenCheckbox">
                  Incluir ajustes
                </label>
              </div>
            </div>
          </div>
          
          <div className="d-flex justify-content-end flex-wrap gap-2 mt-3">
            <button
              onClick={clearFilters}
              className="btn btn-outline-secondary"
            >
              Limpiar filtros
            </button>
            <button
              type="button"
              onClick={() => setViajeModal({ mode: "create" })}
              className="btn btn-outline-primary"
            >
              Nuevo viaje
            </button>
            <button
              onClick={() => setShowRemitoModal(true)}
              className="btn btn-primary"
              disabled={loading}
            >
              {loading ? "Cargando..." : "Crear remito"}
            </button>
          </div>
        </div>
      </div>
      {loading ? (
        <div className="text-center py-5">
          <div className="spinner-border text-primary" role="status">
            <span className="visually-hidden">Cargando...</span>
          </div>
          <p className="mt-2">Cargando historial...</p>
        </div>
      ) : error ? (
        <div className="alert alert-danger">{error}</div>
      ) : (
        <>
          <div className="d-md-none app-card-list mb-3">
            {bundles.length === 0 ? (
              <div className="app-empty">No se encontraron registros con los filtros aplicados</div>
            ) : bundles.map((bundle) => (
              bundle.kind === "viaje" ? (
                <div key={`viaje-${bundle.viajeId}`} className="app-mobile-card">
                  <div className="fw-semibold mb-2">
                    {bundle.rows[0].viajeDirection === "devolucion" ? "Vuelta" : "Salida"}
                    {" · "}
                    {bundle.rows[0].personWhoTook || bundle.rows[0].userName}
                  </div>
                  <div className="app-muted mb-2">
                    {bundle.rows[0].place || "Sin lugar"} · {formatDate(bundle.rows[0].date)}
                  </div>
                  {bundle.rows.map((registro) => (
                    <div key={registro.id} className="border-top pt-2 mt-2">
                      <div className="fw-semibold">{registro.itemName}</div>
                      <div className="small">{getActionLabel(registro.action)} · {registro.amountRetired || registro.amountNotReturned || "0"}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div key={bundle.rows[0].id} className="app-mobile-card">
                  <div className="d-flex justify-content-between gap-2">
                    <div className="fw-semibold">{bundle.rows[0].itemName}</div>
                    <span className={`badge ${getActionColor(bundle.rows[0].action)}`}>
                      {getActionLabel(bundle.rows[0].action)}
                    </span>
                  </div>
                  <div className="app-muted mt-1">
                    {bundle.rows[0].personWhoTook || bundle.rows[0].userName} · {bundle.rows[0].place || "N/A"}
                  </div>
                  <div className="small mt-1">
                    {bundle.rows[0].amountRetired || bundle.rows[0].amountNotReturned || "0"} · {formatDate(bundle.rows[0].date)}
                  </div>
                </div>
              )
            ))}
          </div>
          <div className="table-responsive mb-3 d-none d-md-block">
            <table className="table table-hover app-table">
              <thead className="table-light">
                <tr className="text-center">
                  <th>Elemento</th>
                  <th>Categoría</th>
                  <th>Usuario</th>
                  <th>Responsable</th>
                  <th>Acción</th>
                  <th>Cantidad</th>
                  <th>Lugar</th>
                  <th>Depósito</th>
                  <th>Fecha</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {bundles.length > 0 ? (
                  bundles.map((bundle) => (
                    bundle.kind === "viaje" ? (
                      <Fragment key={`viaje-${bundle.viajeId}`}>
                        <tr className="table-light">
                          <td colSpan="10" className="text-start">
                            <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
                              <div>
                                <span className="fw-semibold">
                                  {bundle.rows[0].viajeDirection === "devolucion" ? "Vuelta" : "Salida"}
                                </span>
                                {" · "}
                                {bundle.rows[0].personWhoTook || bundle.rows[0].userName}
                                {" · "}
                                {bundle.rows[0].place || "Sin lugar"}
                                {" · "}
                                {formatDate(bundle.rows[0].date)}
                              </div>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary"
                                onClick={() => setViajeModal({
                                  mode: "add",
                                  id: bundle.viajeId,
                                  direction: bundle.rows[0].viajeDirection || "retiro",
                                  place: bundle.rows[0].place || "",
                                  person: bundle.rows[0].personWhoTook || bundle.rows[0].userName || "",
                                })}
                              >
                                Agregar a este viaje
                              </button>
                            </div>
                          </td>
                        </tr>
                        {bundle.rows.map((registro) => renderRegistro(registro))}
                      </Fragment>
                    ) : renderRegistro(bundle.rows[0])
                  ))
                ) : (
                  <tr>
                    <td colSpan="10" className="text-center py-5 text-muted">
                      No se encontraron registros con los filtros aplicados
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {historial.length > 0 && (
            <div className="d-flex justify-content-between align-items-center">
              <div>
                Mostrando {(pagination.page - 1) * pagination.pageSize + 1}-
                {Math.min(pagination.page * pagination.pageSize, pagination.totalRecords)} 
                de {pagination.totalRecords} registros
              </div>
              
              <div className="btn-group">
                <button 
                  onClick={() => handlePageChange(pagination.page - 1)}
                  disabled={pagination.page === 1}
                  className="btn btn-outline-primary"
                >
                  Anterior
                </button>
                
                {Array.from({ length: Math.min(5, pagination.totalPages) }, (_, i) => {
                  const pageNum = pagination.page <= 3 
                    ? i + 1 
                    : Math.min(pagination.totalPages - 4, pagination.page - 2) + i;
                  return (
                    <button
                      key={pageNum}
                      onClick={() => handlePageChange(pageNum)}
                      className={`btn ${pagination.page === pageNum ? 'btn-primary' : 'btn-outline-primary'}`}
                    >
                      {pageNum}
                    </button>
                  );
                })}
                
                <button 
                  onClick={() => handlePageChange(pagination.page + 1)}
                  disabled={pagination.page === pagination.totalPages}
                  className="btn btn-outline-primary"
                >
                  Siguiente
                </button>
              </div>
              
              <div className="d-flex align-items-center gap-2">
                <select
                  value={pagination.pageSize}
                  onChange={(e) => setPagination({
                    ...pagination,
                    pageSize: Number(e.target.value),
                    page: 1
                  })}
                  className="form-select form-select-sm w-auto"
                >
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                </select>
                <span>registros por página</span>
              </div>
            </div>
          )}
        </>
      )}

      {photo && (
        <div className="modal show d-block" style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1080 }} onClick={() => setPhoto(null)}>
          <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title mb-0">{photo.name}</h5>
                <button type="button" className="btn-close" aria-label="Cerrar" onClick={() => setPhoto(null)}></button>
              </div>
              <div className="modal-body text-center">
                <img
                  src={photo.kind === "unit"
                    ? getUnitImageUrl({ id: photo.id, has_image: true, image_filename: photo.image_filename })
                    : getItemImageUrl({ id: photo.id, has_image: true, image_filename: photo.image_filename })}
                  alt={photo.name}
                  style={{ maxWidth: "100%", maxHeight: "60vh", objectFit: "contain" }}
                />
                <p className="mt-3 mb-0">{photo.description || "Sin descripción"}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {showRemitoModal && (
  <PackingSlipModal
    onClose={() => setShowRemitoModal(false)}
  />
)}
      {viajeModal && (
        <ViajeModal
          viaje={viajeModal.mode === "add" ? viajeModal : null}
          onClose={() => setViajeModal(null)}
          onSuccess={() => {
            setViajeModal(null);
            fetchHistorial();
          }}
        />
      )}

    </Dashboard>
  );
};

export default Historial;