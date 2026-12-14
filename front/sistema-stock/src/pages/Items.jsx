import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getAllItems, getItemImageUrl, getItems, deleteItemImage, getUnitByCode } from "../api/items";
import { getCategories } from "../api/categories";
import { getSheds } from "../api/sheds";
import { getZones } from "../api/zones";
import { getMovements } from "../api/movements";
import Dashboard from "./Dashboard";
import SwitchShedModal from "../components/SwitchShedModal";
import MovementsModal from "../components/MovementsModal";
import ObservationsModal from "../components/Observaciones";
import DevolverItemModal from "../components/DevolucionModal";
import RetirarItemModal from "../components/RetiroModal";
import DeleteItemModal from "../components/DeleteItemModal";
import UpdateItemModal from "../components/UpdateItem";
import BulkImportModal from "../components/BulkImportModal";
import BulkUpdateModal from "../components/BulkUpdateModal";
import TransferExportModal from "../components/TransferExportModal";
import PackingSlipModal from "../components/CrearRemito";
import TrasladoModal from "../components/TrasladoModal";
import PendingLocationsModal from "../components/PendingLocationsModal";
import ItemHistorialModal from "../components/ItemHistorialModal";
import ItemImageModal from "../components/ItemImageModal";
import ItemDetailModal from "../components/ItemDetailModal";
import { measureMark } from "../measure";
import FeedbackModal from "../components/FeedbackModal";
import { useConfirm } from "../components/ConfirmModal";
import NoVolvioModal from "../components/NoVolvioModal";
import PreparadosModal from "../components/PreparadosModal";
import PrepararChoiceModal from "../components/PrepararChoiceModal";
import { countPreparados } from "../api/preparados";

const isConsumable = (item) => Boolean(item?.is_consumable);
const reservedOf = (item) => Math.max(0, Number(item?.reserved_amount || 0));
const depotOf = (item) => Math.max(0, Number(item?.actualAmount || 0) - reservedOf(item));

const Items = () => {
  const { ask, dialog } = useConfirm();
  const [items, setItems] = useState([]);
  const [sheds, setSheds] = useState([]);
  const [zones, setZones] = useState([]);
  const [categories, setCategories] = useState([]);
  const [filters, setFilters] = useState({ name: "", category: "", shed: "", zone: "" });
  const [selectedItem, setSelectedItem] = useState(null);
  const [showObservationsModal, setShowObservationsModal] = useState(false);
  const [showDevolverModal, setShowDevolverModal] = useState(false);
  const [showRetirarModal, setShowRetirarModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [showMovementsModal, setShowMovementsModal] = useState(false);
  const [movements, setMovements] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, totalRecords: 0, totalPages: 1 });
  const [itemModal, setItemModal] = useState({ open: false, mode: "create", itemId: null });
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [showBulkUpdateModal, setShowBulkUpdateModal] = useState(false);
  const [showPreparados, setShowPreparados] = useState(false);
  const [preparadosDraft, setPreparadosDraft] = useState([]);
  const [preparadosCount, setPreparadosCount] = useState(0);
  const [preparadosInitialTab, setPreparadosInitialTab] = useState("lista");
  const [preparadosPick, setPreparadosPick] = useState(null);
  const [preparadosFocusDraftId, setPreparadosFocusDraftId] = useState(null);
  const [prepararChoice, setPrepararChoice] = useState({ open: false, item: null });
  const [selectedById, setSelectedById] = useState({});
  const [isSelectingFiltered, setIsSelectingFiltered] = useState(false);
  const [showTransferExportModal, setShowTransferExportModal] = useState(false);
  const [pendingRemitoData, setPendingRemitoData] = useState(null);
  const [showRemitoModal, setShowRemitoModal] = useState(false);
  const [showTrasladoModal, setShowTrasladoModal] = useState(false);
  const [showPendingLocationsModal, setShowPendingLocationsModal] = useState(false);
  const [showItemHistorialModal, setShowItemHistorialModal] = useState(false);
  const [itemImageModal, setItemImageModal] = useState({ open: false, mode: "upload" });
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [detailCode, setDetailCode] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [unplacedItem, setUnplacedItem] = useState(null);
  const [codeHit, setCodeHit] = useState(null);

  const [openMenuId, setOpenMenuId] = useState(null);

  useEffect(() => {
    const loadInitialData = async () => {
      try {
        const shedsData = await getSheds();
        setSheds(shedsData);
        try {
          const categoriesData = await getCategories();
          setCategories(Array.isArray(categoriesData) ? categoriesData : []);
        } catch (categoryError) {
          console.error("Error cargando categorías:", categoryError);
        }
      } catch (err) {
        console.error("Error cargando datos:", err);
        setLoadError(err.message || "No se pudieron cargar los depósitos");
      }
    };
    loadInitialData();
  }, []);

  const refreshPreparadosCount = () => {
    countPreparados()
      .then((res) => setPreparadosCount(Number(res?.ready_count || 0)))
      .catch(() => setPreparadosCount(0));
  };

  useEffect(() => {
    refreshPreparadosCount();
  }, []);

  const openPreparadosLista = () => {
    setPreparadosDraft([]);
    setPreparadosPick(null);
    setPreparadosInitialTab("lista");
    setShowPreparados(true);
  };

  const startPrepareItem = (item) => {
    if (!item) return;
    setPrepararChoice({ open: true, item });
  };

  useEffect(() => {
    if (openMenuId == null) return;
    const close = (event) => {
      if (event.target.closest?.("[data-item-menu]")) return;
      setOpenMenuId(null);
    };
    const id = window.setTimeout(() => document.addEventListener("click", close), 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("click", close);
    };
  }, [openMenuId]);

  useEffect(() => {
    const loadZones = async () => {
      if (!filters.shed) {
        setZones([]);
        return;
      }
      try {
        const zonesData = await getZones(filters.shed);
        setZones(zonesData);
      } catch (err) {
        console.error("Error cargando zonas:", err);
        setZones([]);
      }
    };
    loadZones();
  }, [filters.shed]);

  useEffect(() => {
    const delayDebounceFn = setTimeout(async () => {
      setIsLoading(true);
      setLoadError("");
      try {
        const itemsData = await getItems(filters, 1, pagination.pageSize);
        const query = (filters.name || "").trim();
        if (/^[A-Za-z0-9][A-Za-z0-9-]*-\d{2}-\d+$/.test(query)) {
          try {
            setCodeHit(await getUnitByCode(query));
          } catch {
            setCodeHit(null);
          }
        } else {
          setCodeHit(null);
        }
        setItems(itemsData.data);
        setPagination({
          ...pagination,
          page: 1,
          totalRecords: itemsData.pagination.total_records,
          totalPages: itemsData.pagination.total_pages
        });
      } catch (err) {
        console.error("Error aplicando filtros automáticos:", err);
        setItems([]);
        setLoadError(err.message || "No se pudieron cargar los productos");
      } finally {
        setIsLoading(false);
      }
    }, 300);
    return () => clearTimeout(delayDebounceFn);
  }, [filters]);

  const handleFilterChange = (e) => {
    const { name, value } = e.target;
    setFilters((prev) => {
      if (name === "shed") {
        return { ...prev, shed: value, zone: "" };
      }
      return { ...prev, [name]: value };
    });
  };

  const clearFilters = () => {
    setFilters({ name: "", category: "", shed: "", zone: "" });
  };

  const filteredItems = items;

  const movableOnPage = filteredItems.filter((item) => (item.actualAmount || 0) > 0);
  const selectedItems = useMemo(() => Object.values(selectedById), [selectedById]);
  const selectedCount = selectedItems.length;
  const selectedOnPageCount = movableOnPage.filter((item) => selectedById[item.id]).length;
  const allPageSelected = movableOnPage.length > 0 && selectedOnPageCount === movableOnPage.length;

  const handlePageChange = async (newPage, pageSize = pagination.pageSize) => {
    setIsLoading(true);
    try {
      const itemsData = await getItems(filters, newPage, pageSize);
      setItems(itemsData.data);
      setPagination({
        page: newPage,
        pageSize,
        totalRecords: itemsData.pagination.total_records,
        totalPages: itemsData.pagination.total_pages,
      });
    } catch (err) {
      console.error("Error cambiando página:", err);
    } finally {
      setIsLoading(false);
    }
  };

  const getShedName = (shedId) => {
    const shed = sheds.find(s => s.id === shedId);
    return shed ? shed.name : 'Sin asignar';
  };

  const getLocationLabel = (item) => {
    const shed = getShedName(item.shed_id);
    const zone = item.zone_name || "Sin zona";
    return `${shed} / ${zone}`;
  };

  const refreshCurrentPage = async () => {
    const res = await getItems(filters, pagination.page, pagination.pageSize);
    setItems(res.data);
    setPagination((prev) => ({
      ...prev,
      totalRecords: res.pagination.total_records,
      totalPages: res.pagination.total_pages,
    }));
  };

  const handleShowMovements = async (item) => {
    setSelectedItem(item);
    setIsLoading(true);
    try {
      const movs = await getMovements(item.id);
      setMovements(movs);
      setShowMovementsModal(true);
    } catch (err) {
      console.error("Error cargando movimientos:", err);
      setMovements([]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleMoveItem = (item) => {
    setSelectedItem(item);
    setShowMoveModal(true);
  };

  const handleShowDevolverModal = (item) => {
    setSelectedItem(item);
    setShowDevolverModal(true);
  };

  const handleShowRetirarModal = (item) => {
    setSelectedItem(item);
    setShowRetirarModal(true);
  };

  const toggleItemSelection = (item) => {
    if ((item.actualAmount || 0) <= 0) return;
    setSelectedById((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = item;
      }
      return next;
    });
  };

  const togglePageSelection = () => {
    setSelectedById((prev) => {
      const next = { ...prev };
      if (allPageSelected) {
        movableOnPage.forEach((item) => {
          delete next[item.id];
        });
      } else {
        movableOnPage.forEach((item) => {
          next[item.id] = item;
        });
      }
      return next;
    });
  };

  const handleSelectFiltered = async () => {
    setIsSelectingFiltered(true);
    try {
      const all = await getAllItems(filters);
      setSelectedById((prev) => {
        const next = { ...prev };
        all.forEach((item) => {
          if ((item.actualAmount || 0) > 0) {
            next[item.id] = item;
          }
        });
        return next;
      });
    } catch (err) {
      console.error("Error seleccionando filtrados:", err);
      alert(err.message || "No se pudieron seleccionar los productos filtrados");
    } finally {
      setIsSelectingFiltered(false);
    }
  };

  const handleExportSelected = () => {
    const movable = selectedItems.filter((item) => (item.actualAmount || 0) > 0);
    if (movable.length === 0) {
      alert("Seleccioná al menos un producto con stock para trasladar");
      return;
    }
    setShowTransferExportModal(true);
  };

  const transferExportItems = selectedItems
    .filter((item) => (item.actualAmount || 0) > 0)
    .map((item) => ({
      ...item,
      locationLabel: getLocationLabel(item),
    }));

  return (
    <Dashboard title="Inventario">
      {dialog}
      <div className="app-filter-bar">
        <div className="row g-3 align-items-end">
          <div className="col-md-3">
            <label className="form-label small text-secondary mb-1">Nombre</label>
            <input
              type="text"
              name="name"
              value={filters.name}
              onChange={handleFilterChange}
              className="form-control form-control-sm"
              placeholder="Nombre o código"
            />
          </div>
          <div className="col-md-2">
            <label className="form-label small text-secondary mb-1">Categoría</label>
            <select
              name="category"
              value={filters.category}
              onChange={handleFilterChange}
              className="form-select form-select-sm"
            >
              <option value="">Todas</option>
              {categories.map(category => (
                <option key={category.id || category.name} value={category.name}>
                  {category.label || category.name}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-2">
            <label className="form-label small text-secondary mb-1">Depósito</label>
            <select
              name="shed"
              value={filters.shed}
              onChange={handleFilterChange}
              className="form-select form-select-sm"
            >
              <option value="">Todos</option>
              {sheds.map(shed => (
                <option key={shed.id} value={shed.id}>{shed.name}</option>
              ))}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label small text-secondary mb-1">Zona</label>
            <select
              name="zone"
              value={filters.zone}
              onChange={handleFilterChange}
              className="form-select form-select-sm"
              disabled={!filters.shed}
            >
              <option value="">Todas</option>
              {zones.map(zone => (
                <option key={zone.id} value={zone.id}>{zone.name}</option>
              ))}
            </select>
          </div>
          <div className="col-md-2">
            <button
              onClick={clearFilters}
              className="btn btn-sm btn-outline-secondary w-100"
              disabled={isLoading}
            >
              Limpiar
            </button>
          </div>
        </div>
      </div>

      <div className="d-flex flex-column flex-md-row justify-content-md-between align-items-stretch align-items-md-center gap-2 mb-3">
        <div className="d-flex align-items-center justify-content-between gap-3">
          <p className="app-muted mb-0">
            {pagination.totalRecords} producto{pagination.totalRecords === 1 ? "" : "s"}
          </p>
          <button
            type="button"
            className="btn btn-link btn-sm text-decoration-none px-0"
            onClick={handleSelectFiltered}
            disabled={isSelectingFiltered || isLoading || pagination.totalRecords === 0}
          >
            {isSelectingFiltered ? "Seleccionando..." : "Seleccionar filtrados"}
          </button>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <Link to="/piezas?tab=repuestos" className="btn btn-outline-secondary btn-sm">
            Repuestos
          </Link>
          <button
            onClick={() => setShowBulkImportModal(true)}
            className="btn btn-outline-primary btn-sm"
            disabled={isLoading}
          >
            Carga masiva
          </button>
          <button
            onClick={() => setShowBulkUpdateModal(true)}
            className="btn btn-outline-primary btn-sm"
            disabled={isLoading}
          >
            Actualización masiva
          </button>
          <button
            onClick={openPreparadosLista}
            className="btn btn-outline-success btn-sm"
            disabled={isLoading}
          >
            Preparados{preparadosCount > 0 ? ` (${preparadosCount})` : ""}
          </button>
          <button
            onClick={() => setItemModal({ open: true, mode: "create", itemId: null })}
            className="btn btn-primary btn-sm"
            disabled={isLoading}
          >
            {isLoading ? "Cargando..." : "Agregar"}
          </button>
        </div>
      </div>

      {selectedCount > 0 && (
        <div className="app-selection-bar d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <span className="fw-semibold">
            {selectedCount} producto{selectedCount === 1 ? "" : "s"} seleccionado{selectedCount === 1 ? "" : "s"}
          </span>
          <div className="d-flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={handleSelectFiltered}
              disabled={isSelectingFiltered || isLoading}
            >
              {isSelectingFiltered ? "Seleccionando..." : "Seleccionar filtrados"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleExportSelected}
            >
              Exportar traslado
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={() => setSelectedById({})}
            >
              Limpiar selección
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-center my-5">
          <div className="spinner-border text-primary" role="status">
            <span className="visually-hidden">Cargando...</span>
          </div>
        </div>
      ) : codeHit ? (
        <div className="border rounded-3 p-3 bg-white">
          <div className="d-flex flex-wrap justify-content-between align-items-start gap-3">
            <div>
              <div className="fs-5 fw-bold">{codeHit.code}</div>
              {codeHit.name && <div className="fw-semibold">{codeHit.name}</div>}
              <div className="text-secondary">
                {codeHit.item_name}
                {codeHit.status_label ? ` · ${codeHit.status_label}` : ""}
                {codeHit.status === "en_stock"
                  ? (codeHit.zone_name ? ` · ${codeHit.zone_name}` : "")
                  : (codeHit.last_place ? ` · ${codeHit.last_place}` : "")}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setDetailCode(codeHit.code);
                setSelectedItem({
                  id: codeHit.item_id,
                  name: codeHit.item_name,
                  category: codeHit.category,
                  track_units: true,
                });
                setShowDetailModal(true);
              }}
            >
              Ver en detalle
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="d-md-none d-flex flex-column gap-3">
            {filteredItems.length > 0 ? (
              filteredItems.map((item) => {
                const isOutOfStock = depotOf(item) === 0;
                const cantEliminate = item.actualAmount != item.totalAmount;
                const canReturn = item.actualAmount !== item.totalAmount;
                const moreOpen = openMenuId === item.id;
                return (
                  <div key={item.id} className={`border rounded-3 p-3 ${selectedById[item.id] ? "border-primary" : ""}`}>
                    <div className="d-flex align-items-start gap-2 mb-2">
                      <input
                        type="checkbox"
                        className="form-check-input mt-1"
                        checked={Boolean(selectedById[item.id])}
                        onChange={() => toggleItemSelection(item)}
                        disabled={isOutOfStock}
                        aria-label={`Seleccionar ${item.name}`}
                      />
                      {item.has_image ? (
                        <img
                          src={getItemImageUrl(item)}
                          alt={item.name}
                          className="item-thumb"
                          onClick={() => {
                            setSelectedItem(item);
                            setItemImageModal({ open: true, mode: "view" });
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="item-thumb-placeholder"
                          onClick={() => {
                            setSelectedItem(item);
                            setItemImageModal({ open: true, mode: "upload" });
                          }}
                        >
                          <i className="bi bi-camera"></i>
                        </button>
                      )}
                      <div className="min-w-0">
                        <div className="fw-semibold text-dark">{item.name}</div>
                        {item.description && (
                          <div className="app-muted text-truncate">{item.description}</div>
                        )}
                        <span className={`badge mt-1 ${isConsumable(item) ? "bg-warning text-dark" : "bg-secondary"}`}>
                          {isConsumable(item) ? "Insumo" : "Herramienta"}
                        </span>
                      </div>
                    </div>
                    <div className="small text-secondary mb-1">{getLocationLabel(item)}</div>
                    <div className={`fw-semibold mb-2 ${isOutOfStock ? "text-danger" : "text-dark"}`}>
                      {depotOf(item)}{measureMark(item.unit)} en depósito
                      {reservedOf(item) > 0 ? ` · ${reservedOf(item)}${measureMark(item.unit)} preparados` : ""}
                      {item.totalAmount !== depotOf(item) ? ` · ${item.totalAmount}${measureMark(item.unit)} en total` : ""}
                    </div>
                    {item.missing_amount > 0 && (
                      <div className="small text-warning-emphasis mb-2">
                        {item.missing_amount}{measureMark(item.unit)} sin ubicar{" "}
                        <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setUnplacedItem(item)}>
                          Resolver
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 mb-2"
                      onClick={() => {
                        setDetailCode("");
                        setSelectedItem(item);
                        setShowDetailModal(true);
                      }}
                    >
                      Ver en detalle
                    </button>
                    <div className="d-flex gap-2 mb-2">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger flex-fill"
                        disabled={isOutOfStock || isLoading}
                        onClick={() => handleShowRetirarModal(item)}
                      >
                        Retirar
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-success flex-fill"
                        disabled={!canReturn || isLoading}
                        onClick={() => handleShowDevolverModal(item)}
                      >
                        Devolver
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary w-100 mb-2"
                      disabled={isOutOfStock || isLoading}
                      onClick={() => startPrepareItem(item)}
                    >
                      Preparar para retirar
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-light border w-100"
                      data-item-menu="true"
                      disabled={isLoading}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenuId((prev) => (prev === item.id ? null : item.id));
                      }}
                    >
                      {moreOpen ? "Cerrar" : "Más"}
                    </button>
                    {moreOpen && (
                      <div className="d-grid gap-1 mt-2" data-item-menu="true">
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { setOpenMenuId(null); setSelectedItem(item); setItemImageModal({ open: true, mode: "upload" }); }}>
                          {item.has_image ? "Actualizar imagen" : "Cargar imagen"}
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={!item.has_image} onClick={() => { setOpenMenuId(null); setSelectedItem(item); setItemImageModal({ open: true, mode: "view" }); }}>
                          Ver imagen
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-danger" disabled={!item.has_image} onClick={async () => {
                          setOpenMenuId(null);
                          if (!(await ask({ title: "Eliminar imagen", message: `¿Eliminar la imagen de "${item.name}"?`, confirmLabel: "Eliminar", tone: "danger" }))) return;
                          try {
                            await deleteItemImage(item.id);
                            refreshCurrentPage();
                          } catch (err) {
                            window.alert(err.message || "No se pudo eliminar la imagen");
                          }
                        }}>
                          Eliminar imagen
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { setOpenMenuId(null); setItemModal({ open: true, mode: "update", itemId: item.id }); }}>
                          Actualizar stock
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { setOpenMenuId(null); setSelectedItem(item); setShowObservationsModal(true); }}>
                          Observaciones
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={!canReturn} onClick={() => { setOpenMenuId(null); setSelectedItem(item); setShowPendingLocationsModal(true); }}>
                          Ver dónde están
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={isOutOfStock} onClick={() => { setOpenMenuId(null); handleMoveItem(item); }}>
                          Mover
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={!canReturn} onClick={() => { setOpenMenuId(null); setSelectedItem(item); setShowTrasladoModal(true); }}>
                          Trasladar entre obras
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { setOpenMenuId(null); handleShowMovements(item); }}>
                          Historial de movimientos
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { setOpenMenuId(null); setSelectedItem(item); setShowItemHistorialModal(true); }}>
                          Historial de retiros
                        </button>
                        <button type="button" className="btn btn-sm btn-outline-danger" disabled={cantEliminate} onClick={() => { setOpenMenuId(null); setSelectedItem(item); setShowDeleteModal(true); }}>
                          Eliminar
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="text-center text-muted py-5">
                {loadError || "No se encontraron productos con los filtros aplicados"}
              </div>
            )}
          </div>

          <div className={`d-none d-md-block table-responsive${openMenuId != null ? " table-menu-open" : ""}`}>
            <table className="table app-table mb-0">
              <thead>
                <tr>
                  <th style={{ width: 42 }}>
                    <input
                      type="checkbox"
                      className="form-check-input"
                      checked={allPageSelected}
                      ref={(el) => {
                        if (el) {
                          el.indeterminate = selectedOnPageCount > 0 && !allPageSelected;
                        }
                      }}
                      onChange={togglePageSelection}
                      disabled={movableOnPage.length === 0}
                      title="Seleccionar productos con stock de esta página"
                    />
                  </th>
                  <th>Producto</th>
                  <th>Categoría</th>
                  <th>Ubicación</th>
                  <th className="text-end">Stock</th>
                  <th className="text-end">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.length > 0 ? (
                filteredItems.map((item, rowIndex) => {
                  const isOutOfStock = depotOf(item) === 0;
                  const cantEliminate = item.actualAmount != item.totalAmount;
                  const canReturn = item.actualAmount !== item.totalAmount;
                  const menuDropUp =
                    filteredItems.length <= 3 || rowIndex >= filteredItems.length - 2;
                  return (
                    <tr key={item.id} className={selectedById[item.id] ? "is-selected" : ""}>
                      <td>
                        <input
                          type="checkbox"
                          className="form-check-input"
                          checked={Boolean(selectedById[item.id])}
                          onChange={() => toggleItemSelection(item)}
                          disabled={isOutOfStock}
                          title={isOutOfStock ? "Sin stock: no se puede trasladar" : `Seleccionar ${item.name}`}
                          aria-label={`Seleccionar ${item.name}`}
                        />
                      </td>
                      <td>
                        <div className="d-flex align-items-start gap-2">
                          {item.has_image ? (
                            <img
                              src={getItemImageUrl(item)}
                              alt={item.name}
                              className="item-thumb"
                              title="Ver imagen"
                              onClick={() => {
                                setSelectedItem(item);
                                setItemImageModal({ open: true, mode: "view" });
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              className="item-thumb-placeholder"
                              title="Cargar imagen"
                              onClick={() => {
                                setSelectedItem(item);
                                setItemImageModal({ open: true, mode: "upload" });
                              }}
                            >
                              <i className="bi bi-camera"></i>
                            </button>
                          )}
                          <div>
                            <div className="fw-semibold text-dark">{item.name}</div>
                            {item.description && (
                              <div className="app-muted text-truncate" style={{ maxWidth: 280 }}>
                                {item.description}
                              </div>
                            )}
                            <span
                              className={`badge mt-1 ${
                                isConsumable(item) ? "bg-warning text-dark" : "bg-secondary"
                              }`}
                            >
                              {isConsumable(item) ? "Insumo" : "Herramienta"}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="text-secondary">{item.category}</td>
                      <td>
                        <span className="text-dark">{getLocationLabel(item)}</span>
                      </td>
                      <td className="text-end">
                        <div className={`fw-semibold ${isOutOfStock ? "text-danger" : "text-dark"}`}>
                          {depotOf(item)}{measureMark(item.unit)} en depósito
                        </div>
                        {reservedOf(item) > 0 && (
                          <div className="app-muted small">{reservedOf(item)}{measureMark(item.unit)} preparados</div>
                        )}
                        {item.totalAmount !== depotOf(item) && (
                          <div className="app-muted small">{item.totalAmount}{measureMark(item.unit)} en total</div>
                        )}
                        {item.missing_amount > 0 && (
                          <div className="small text-warning-emphasis">
                            {item.missing_amount}{measureMark(item.unit)} sin ubicar{" "}
                            <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setUnplacedItem(item)}>
                              Resolver
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0"
                          onClick={() => {
                            setDetailCode("");
                            setSelectedItem(item);
                            setShowDetailModal(true);
                          }}
                        >
                          Ver en detalle
                        </button>
                      </td>
                      <td className="text-end">
                        <div className="d-inline-flex align-items-center gap-1">
                          <button
                            onClick={() => handleShowRetirarModal(item)}
                            disabled={depotOf(item) === 0 || isLoading}
                            className="btn btn-sm btn-outline-danger"
                            title="Retirar"
                          >
                            Retirar
                          </button>
                          <button
                            onClick={() => startPrepareItem(item)}
                            disabled={depotOf(item) === 0 || isLoading}
                            className="btn btn-sm btn-outline-primary"
                            title="Preparar para retirar"
                          >
                            Preparar
                          </button>
                          <button
                            onClick={() => handleShowDevolverModal(item)}
                            disabled={!canReturn || isLoading}
                            className="btn btn-sm btn-outline-success"
                            title="Devolver"
                          >
                            Devolver
                          </button>
                          <div className={`dropdown${menuDropUp ? " dropup" : ""}`}>
                            <button
                              className="btn btn-sm btn-light border"
                              type="button"
                              aria-expanded={openMenuId === item.id}
                              disabled={isLoading}
                              title="Más acciones"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenMenuId((prev) => (prev === item.id ? null : item.id));
                              }}
                            >
                              <i className="bi bi-three-dots"></i>
                            </button>
                            {openMenuId === item.id && (
                              <ul
                                className="dropdown-menu dropdown-menu-end show shadow-sm item-actions-menu"
                                style={{
                                  display: "block",
                                  position: "absolute",
                                  right: 0,
                                  left: "auto",
                                  zIndex: 1055,
                                  ...(menuDropUp
                                    ? { bottom: "100%", top: "auto", marginBottom: "0.25rem" }
                                    : { top: "100%", marginTop: "0.25rem" }),
                                }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setSelectedItem(item);
                                      setItemImageModal({
                                        open: true,
                                        mode: "upload",
                                      });
                                    }}
                                  >
                                    {item.has_image ? "Actualizar imagen" : "Cargar imagen"}
                                  </button>
                                </li>
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    disabled={!item.has_image}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setSelectedItem(item);
                                      setItemImageModal({ open: true, mode: "view" });
                                    }}
                                  >
                                    Ver imagen
                                  </button>
                                </li>
                                <li>
                                  <button
                                    className="dropdown-item text-danger"
                                    type="button"
                                    disabled={!item.has_image}
                                    onClick={async () => {
                                      setOpenMenuId(null);
                                      if (!(await ask({ title: "Eliminar imagen", message: `¿Eliminar la imagen de "${item.name}"?`, confirmLabel: "Eliminar", tone: "danger" }))) return;
                                      try {
                                        await deleteItemImage(item.id);
                                        refreshCurrentPage();
                                      } catch (err) {
                                        window.alert(err.message || "No se pudo eliminar la imagen");
                                      }
                                    }}
                                  >
                                    Eliminar imagen
                                  </button>
                                </li>
                                <li><hr className="dropdown-divider" /></li>
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setItemModal({
                                        open: true,
                                        mode: "update",
                                        itemId: item.id,
                                      });
                                    }}
                                  >
                                    Actualizar stock
                                  </button>
                                </li>
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setSelectedItem(item);
                                      setShowObservationsModal(true);
                                    }}
                                  >
                                    Observaciones
                                  </button>
                                </li>
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    disabled={!canReturn}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setSelectedItem(item);
                                      setShowPendingLocationsModal(true);
                                    }}
                                  >
                                    Ver dónde están
                                  </button>
                                </li>
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    disabled={isOutOfStock}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      handleMoveItem(item);
                                    }}
                                  >
                                    Mover
                                  </button>
                                </li>
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    disabled={!canReturn}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setSelectedItem(item);
                                      setShowTrasladoModal(true);
                                    }}
                                  >
                                    Trasladar entre obras
                                  </button>
                                </li>
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      handleShowMovements(item);
                                    }}
                                  >
                                    Historial de movimientos
                                  </button>
                                </li>
                                <li>
                                  <button
                                    className="dropdown-item"
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setSelectedItem(item);
                                      setShowItemHistorialModal(true);
                                    }}
                                  >
                                    Historial de retiros
                                  </button>
                                </li>
                                <li><hr className="dropdown-divider" /></li>
                                <li>
                                  <button
                                    className="dropdown-item text-danger"
                                    type="button"
                                    disabled={cantEliminate}
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setSelectedItem(item);
                                      setShowDeleteModal(true);
                                    }}
                                  >
                                    Eliminar
                                  </button>
                                </li>
                              </ul>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })) : (
                  <tr>
                    <td colSpan="6" className="text-center text-muted py-5">
                      {loadError || "No se encontraron productos con los filtros aplicados"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {items.length > 0 && (
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mt-4">
              <div className="app-muted">
                Mostrando {(pagination.page - 1) * pagination.pageSize + 1}-
                {Math.min(pagination.page * pagination.pageSize, pagination.totalRecords)}
                {" "}de {pagination.totalRecords}
              </div>

              <div className="btn-group btn-group-sm">
                <button
                  onClick={() => handlePageChange(pagination.page - 1)}
                  disabled={pagination.page === 1 || isLoading}
                  className="btn btn-outline-secondary"
                >
                  Anterior
                </button>
                <button className="btn btn-light border" disabled>
                  {pagination.page} / {pagination.totalPages}
                </button>
                <button
                  onClick={() => handlePageChange(pagination.page + 1)}
                  disabled={pagination.page === pagination.totalPages || isLoading}
                  className="btn btn-outline-secondary"
                >
                  Siguiente
                </button>
              </div>

              <div className="d-flex align-items-center gap-2">
                <span className="app-muted">Mostrar</span>
                <select
                  value={pagination.pageSize}
                  onChange={(e) => {
                    handlePageChange(1, Number(e.target.value));
                  }}
                  className="form-select form-select-sm w-auto"
                  disabled={isLoading}
                >
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                </select>
              </div>
            </div>
          )}
        </>
      )}

      {showMoveModal && selectedItem && (
        <SwitchShedModal
          item={selectedItem}
          isOpen={showMoveModal}
          onClose={() => setShowMoveModal(false)}
          refreshItems={refreshCurrentPage}
          sheds={sheds}
        />
      )}

      <MovementsModal
        isOpen={showMovementsModal}
        item={selectedItem}
        movements={movements}
        onClose={() => setShowMovementsModal(false)}
      />

      {showObservationsModal && selectedItem && (
        <ObservationsModal
          itemId={selectedItem.id}
          isOpen={showObservationsModal}
          onClose={() => setShowObservationsModal(false)}
        />
      )}

      {showDevolverModal && selectedItem && (
        <DevolverItemModal
          itemId={selectedItem.id}
          isOpen={showDevolverModal}
          onClose={() => setShowDevolverModal(false)}
          onSuccess={refreshCurrentPage}
          onFinished={(result) => {
            if (result?.type === "success") setFeedback(result);
          }}
        />
      )}

      <NoVolvioModal
        isOpen={Boolean(unplacedItem)}
        onClose={() => setUnplacedItem(null)}
        onSuccess={refreshCurrentPage}
        onFinished={setFeedback}
        itemId={unplacedItem?.id}
        itemName={unplacedItem?.name || ""}
        unplaced={unplacedItem?.missing_amount || 0}
      />

      {showTrasladoModal && selectedItem && (
        <TrasladoModal
          itemId={selectedItem.id}
          isOpen={showTrasladoModal}
          onClose={() => setShowTrasladoModal(false)}
          onSuccess={refreshCurrentPage}
          onFinished={(result) => {
            if (result?.type === "success") setFeedback(result);
          }}
        />
      )}

      {showPendingLocationsModal && selectedItem && (
        <PendingLocationsModal
          itemId={selectedItem.id}
          isOpen={showPendingLocationsModal}
          onClose={() => setShowPendingLocationsModal(false)}
        />
      )}

      {showItemHistorialModal && selectedItem && (
        <ItemHistorialModal
          itemId={selectedItem.id}
          isOpen={showItemHistorialModal}
          onClose={() => setShowItemHistorialModal(false)}
        />
      )}

      {showRetirarModal && selectedItem && (
        <RetirarItemModal
          itemId={selectedItem.id}
          isOpen={showRetirarModal}
          onClose={() => setShowRetirarModal(false)}
          onSuccess={refreshCurrentPage}
          onGenerateRemito={(remitoData) => {
            setPendingRemitoData(remitoData);
            setShowRemitoModal(true);
          }}
        />
      )}

      {showRemitoModal && pendingRemitoData && (
        <PackingSlipModal
          item={pendingRemitoData.item}
          amount={pendingRemitoData.amount}
          place={pendingRemitoData.place}
          personWhoTook={pendingRemitoData.personWhoTook}
          onClose={() => {
            setShowRemitoModal(false);
            setPendingRemitoData(null);
          }}
        />
      )}

      {showDeleteModal && selectedItem && (
        <DeleteItemModal
          itemId={selectedItem.id}
          isOpen={showDeleteModal}
          onClose={() => setShowDeleteModal(false)}
          onSuccess={refreshCurrentPage}
        />
      )}

      {showDetailModal && selectedItem && (
        <ItemDetailModal
          item={selectedItem}
          isOpen={showDetailModal}
          focusCode={detailCode}
          onClose={() => {
            setShowDetailModal(false);
            setDetailCode("");
          }}
          onChanged={(patch) => {
            if (patch && typeof patch === "object") {
              setSelectedItem((prev) => (prev ? { ...prev, ...patch } : prev));
            }
            refreshCurrentPage();
          }}
          onAddToPreparado={() => {
            const item = selectedItem;
            setShowDetailModal(false);
            setDetailCode("");
            startPrepareItem(item);
          }}
        />
      )}

      <PrepararChoiceModal
        open={prepararChoice.open}
        item={prepararChoice.item}
        onClose={() => setPrepararChoice({ open: false, item: null })}
        onChosen={({ item, draftId, cartName }) => {
          setPrepararChoice({ open: false, item: null });
          setPreparadosDraft([]);
          setPreparadosFocusDraftId(draftId || null);
          setPreparadosPick({
            itemId: item.id,
            label: item.name,
            name: item.name,
            actualAmount: item.actualAmount,
            draftId,
            cartName,
          });
          setPreparadosInitialTab("armar");
          setShowPreparados(true);
        }}
      />

      <PreparadosModal
        isOpen={showPreparados}
        onClose={() => {
          setShowPreparados(false);
          setPreparadosDraft([]);
          setPreparadosPick(null);
          setPreparadosFocusDraftId(null);
          refreshPreparadosCount();
        }}
        initialTab={preparadosInitialTab}
        draftLines={preparadosDraft}
        onDraftConsumed={() => setPreparadosDraft([])}
        pickItem={preparadosPick}
        focusDraftId={preparadosFocusDraftId}
        onPickConsumed={() => setPreparadosPick(null)}
        onChanged={() => {
          refreshPreparadosCount();
          refreshCurrentPage();
        }}
      />

      {itemModal.open && (
        <UpdateItemModal
          isOpen={itemModal.open}
          mode={itemModal.mode}
          itemId={itemModal.itemId}
          onClose={() => setItemModal({ open: false, mode: "create", itemId: null })}
          refreshItems={refreshCurrentPage}
        />
      )}

      <BulkImportModal
        isOpen={showBulkImportModal}
        onClose={() => setShowBulkImportModal(false)}
        onSuccess={refreshCurrentPage}
      />

      <BulkUpdateModal
        isOpen={showBulkUpdateModal}
        onClose={() => setShowBulkUpdateModal(false)}
        onSuccess={() => {
          setSelectedById({});
          refreshCurrentPage();
        }}
      />

      <TransferExportModal
        isOpen={showTransferExportModal}
        items={transferExportItems}
        onClose={() => setShowTransferExportModal(false)}
      />

      <ItemImageModal
        isOpen={itemImageModal.open}
        mode={itemImageModal.mode}
        item={selectedItem}
        onClose={() => setItemImageModal({ open: false, mode: "upload" })}
        onSuccess={refreshCurrentPage}
      />

      <FeedbackModal
        open={Boolean(feedback)}
        type={feedback?.type}
        message={feedback?.message}
        onClose={() => setFeedback(null)}
      />
    </Dashboard>
  );
};

export default Items;
