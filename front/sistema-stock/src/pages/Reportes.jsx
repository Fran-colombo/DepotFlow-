import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  createReport,
  deleteReport,
  downloadInventarioExcel,
  getConsumoReport,
  getInventarioReport,
  getMovimientosReport,
  getPendientesReport,
  getReports,
  getReportSubcategories,
  getStockBajoReport,
  sendReportNow,
  updateReport,
} from "../api/reports";
import { getItemById, getItems } from "../api/items";
import FeedbackModal from "../components/FeedbackModal";
import { useConfirm } from "../components/ConfirmModal";
import Dashboard from "./Dashboard";

const KIND_OPTIONS = [
  ["pending", "Pendientes (fuera del depósito)"],
  ["broken", "Rotos"],
  ["no_stock", "Sin stock"],
];

const KIND_LABELS = {
  pending: "Pendientes",
  broken: "Rotos",
  no_stock: "Sin stock",
};

const ANALYSIS_OPTIONS = [
  ["inventario", "Inventario por subcategoría"],
  ["inventario-detalle", "Inventario detallado"],
  ["consumo", "Consumo y restock"],
  ["movimientos", "Movimientos del período"],
  ["stock", "Stock bajo / sin stock"],
  ["pendientes", "Pendientes por obra"],
];

const INVENTARIO_FAMILIES = [
  ["", "Todo"],
  ["herramienta", "Máquinas y herramientas"],
  ["auto", "Autos"],
  ["carro", "Carros"],
];

const emptyForm = {
  name: "Pendientes por obra",
  frequency: "monthly",
  combine: true,
  enabled: true,
  item_ids: [],
  kind: ["pending"],
};

const kindLabel = (kinds) => {
  const values = Array.isArray(kinds) && kinds.length ? kinds : ["pending"];
  return values.map((kind) => KIND_LABELS[kind] || kind).join(" + ");
};

const formatLastSent = (value) => {
  if (!value) return "Nunca";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Nunca";
  return date.toLocaleString("es-AR");
};

const pad = (n) => String(n).padStart(2, "0");
const todayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};
const monthsAgoKey = (months) => {
  const now = new Date();
  now.setMonth(now.getMonth() - months);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const ReportesPage = () => {
  const { ask, dialog } = useConfirm();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") === "alertas" ? "alertas" : "analisis";
  const analysis = ANALYSIS_OPTIONS.some(([key]) => key === searchParams.get("view"))
    ? searchParams.get("view")
    : "consumo";

  const [reports, setReports] = useState([]);
  const [subcategories, setSubcategories] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingId, setSendingId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const [dateFrom, setDateFrom] = useState(monthsAgoKey(6));
  const [dateTo, setDateTo] = useState(todayKey());
  const [itemQuery, setItemQuery] = useState("");
  const [itemOptions, setItemOptions] = useState([]);
  const [itemId, setItemId] = useState(searchParams.get("item") ? Number(searchParams.get("item")) : "");
  const [itemLabel, setItemLabel] = useState("");
  const [threshold, setThreshold] = useState(0);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [consumo, setConsumo] = useState(null);
  const [movimientos, setMovimientos] = useState(null);
  const [stockBajo, setStockBajo] = useState(null);
  const [pendientes, setPendientes] = useState(null);
  const [inventario, setInventario] = useState(null);
  const [inventarioFilter, setInventarioFilter] = useState("");
  const [inventarioFamily, setInventarioFamily] = useState("");
  const [exportingInventario, setExportingInventario] = useState(false);
  const [selectedObra, setSelectedObra] = useState("");

  const setTab = (next) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    if (next === "analisis" && !params.get("view")) params.set("view", "consumo");
    setSearchParams(params);
  };

  const setView = (next) => {
    const params = new URLSearchParams(searchParams);
    params.set("tab", "analisis");
    params.set("view", next);
    setSearchParams(params);
  };

  const load = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const [reportsRes, itemsRes] = await Promise.all([getReports(), getReportSubcategories()]);
      setReports(Array.isArray(reportsRes?.data) ? reportsRes.data : []);
      setSubcategories(Array.isArray(itemsRes?.data) ? itemsRes.data : []);
      return true;
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudieron cargar los reportes" });
      return false;
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    const raw = searchParams.get("item");
    if (!raw) return;
    const id = Number(raw);
    if (!id) return;
    setItemId(id);
    getItemById(id)
      .then((res) => {
        const item = res?.item || res;
        if (item?.name) setItemLabel(item.name);
      })
      .catch(() => {});
  }, [searchParams]);

  useEffect(() => {
    const term = itemQuery.trim();
    if (!term) {
      setItemOptions([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      getItems({ name: term }, 1, 30)
        .then((res) => {
          setItemOptions(
            (res.data || []).map((item) => ({
              id: item.id,
              name: item.name || "",
              category: item.category || "",
            }))
          );
        })
        .catch(() => setItemOptions([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [itemQuery]);

  useEffect(() => {
    if (tab !== "analisis") return undefined;
    let cancelled = false;
    const run = async () => {
      setAnalysisLoading(true);
      setAnalysisError("");
      try {
        if (analysis === "consumo") {
          if (!itemId) {
            if (!cancelled) {
              setConsumo(null);
              setAnalysisLoading(false);
            }
            return;
          }
          const data = await getConsumoReport({ itemId, dateFrom, dateTo });
          if (!cancelled) setConsumo(data);
        } else if (analysis === "movimientos") {
          const data = await getMovimientosReport({ dateFrom, dateTo });
          if (!cancelled) setMovimientos(data);
        } else if (analysis === "stock") {
          const data = await getStockBajoReport(Number(threshold) || 0);
          if (!cancelled) setStockBajo(data);
        } else if (analysis === "pendientes") {
          const data = await getPendientesReport(selectedObra || undefined);
          if (!cancelled) setPendientes(data);
        } else if (analysis === "inventario" || analysis === "inventario-detalle") {
          const data = await getInventarioReport();
          if (!cancelled) setInventario(data);
        }
      } catch (err) {
        if (!cancelled) setAnalysisError(err.message || "No se pudo cargar el análisis");
      } finally {
        if (!cancelled) setAnalysisLoading(false);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [tab, analysis, itemId, dateFrom, dateTo, threshold, selectedObra]);

  const visibleItems = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return subcategories;
    return subcategories.filter((item) => (
      (item.name || "").toLowerCase().includes(needle)
      || (item.category || "").toLowerCase().includes(needle)
    ));
  }, [filter, subcategories]);

  const startEdit = (report) => {
    setEditingId(report.id);
    setForm({
      name: report.name || "",
      frequency: report.frequency || "monthly",
      combine: report.combine !== false,
      enabled: report.enabled !== false,
      item_ids: Array.isArray(report.item_ids) ? report.item_ids : [],
      kind: Array.isArray(report.kind) && report.kind.length ? report.kind : ["pending"],
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm(emptyForm);
  };

  const toggleItem = (itemIdValue) => {
    setForm((current) => {
      const selected = new Set(current.item_ids);
      if (selected.has(itemIdValue)) selected.delete(itemIdValue);
      else selected.add(itemIdValue);
      return { ...current, item_ids: Array.from(selected) };
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const name = form.name.trim();
    if (!name) return;
    setSaving(true);
    const payload = {
      name,
      frequency: form.frequency,
      combine: form.combine,
      enabled: form.enabled,
      item_ids: form.item_ids,
      kind: form.kind,
    };
    try {
      if (editingId != null) {
        await updateReport(editingId, payload);
        setFeedback({ type: "success", message: "Reporte actualizado" });
      } else {
        await createReport(payload);
        setFeedback({ type: "success", message: "Reporte creado" });
      }
      cancelEdit();
      await load({ silent: true });
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudo guardar" });
    } finally {
      setSaving(false);
    }
  };

  const sendNow = async (report) => {
    setSendingId(report.id);
    try {
      const result = await sendReportNow(report.id);
      const count = result?.sent ?? 0;
      setFeedback({
        type: "success",
        message: count ? `Se enviaron ${count} mail${count === 1 ? "" : "s"}` : "No había datos para enviar",
      });
      await load({ silent: true });
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudo enviar" });
    } finally {
      setSendingId(null);
    }
  };

  const remove = async (report) => {
    if (!(await ask({ title: "Borrar reporte", message: `¿Borrar el reporte ${report.name}?`, confirmLabel: "Borrar", tone: "danger" }))) return;
    try {
      await deleteReport(report.id);
      if (editingId === report.id) cancelEdit();
      await load({ silent: true });
      setFeedback({ type: "success", message: "Reporte borrado" });
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudo borrar" });
    }
  };

  const pickItem = (item) => {
    setItemId(item.id);
    setItemLabel(item.name);
    setItemQuery("");
    setItemOptions([]);
    const params = new URLSearchParams(searchParams);
    params.set("tab", "analisis");
    params.set("view", "consumo");
    params.set("item", String(item.id));
    setSearchParams(params);
  };

  const allSelected = form.item_ids.length === 0;

  const inventarioDetalle = analysis === "inventario-detalle";
  const inventarioRows = useMemo(() => {
    const rows = inventarioDetalle ? inventario?.detail || [] : inventario?.data || [];
    const family = inventarioFamily;
    const needle = inventarioFilter.trim().toLowerCase();
    return rows.filter((row) => {
      if (family && row.family !== family) return false;
      if (!needle) return true;
      const blob = `${row.name || ""} ${row.subcategory || ""} ${row.description || ""} ${row.code || ""} ${row.category || ""} ${row.place || ""} ${row.detail || ""}`.toLowerCase();
      return blob.includes(needle);
    });
  }, [inventario, inventarioFamily, inventarioFilter, inventarioDetalle]);

  const exportInventario = async () => {
    setExportingInventario(true);
    try {
      await downloadInventarioExcel();
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudo exportar" });
    } finally {
      setExportingInventario(false);
    }
  };

  return (
    <Dashboard title="Reportes">
      {dialog}
      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === "analisis" ? "active" : ""}`} onClick={() => setTab("analisis")}>
            Análisis
          </button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === "alertas" ? "active" : ""}`} onClick={() => setTab("alertas")}>
            Alertas por mail
          </button>
        </li>
      </ul>

      {tab === "analisis" && (
        <>
          <p className="text-secondary">
            Miradas rápidas de inventario, consumo, ingresos, stock bajo y pendientes. Hay un inventario por subcategoría y otro detallado, pieza por pieza.
          </p>
          <div className="d-flex flex-wrap gap-2 mb-3">
            {ANALYSIS_OPTIONS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`btn btn-sm ${analysis === key ? "btn-primary" : "btn-outline-primary"}`}
                onClick={() => setView(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {(analysis === "consumo" || analysis === "movimientos") && (
            <div className="row g-2 mb-3">
              <div className="col-md-3">
                <label className="form-label">Desde</label>
                <input type="date" className="form-control" value={dateFrom} onChange={(e) => setDateFrom(e.target.value || monthsAgoKey(6))} />
              </div>
              <div className="col-md-3">
                <label className="form-label">Hasta</label>
                <input type="date" className="form-control" value={dateTo} onChange={(e) => setDateTo(e.target.value || todayKey())} />
              </div>
            </div>
          )}

          {analysis === "consumo" && (
            <div className="card mb-3">
              <div className="card-body">
                <label className="form-label">Producto</label>
                <input
                  className="form-control"
                  placeholder="Buscar producto…"
                  value={itemQuery}
                  onChange={(e) => setItemQuery(e.target.value)}
                />
                {itemLabel && (
                  <div className="form-text">
                    Elegido: <strong>{itemLabel}</strong>
                    {" · "}
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 align-baseline"
                      onClick={() => navigate(`/historial`)}
                    >
                      Ver en Historial
                    </button>
                  </div>
                )}
                {itemOptions.length > 0 && (
                  <div className="border rounded mt-2" style={{ maxHeight: 200, overflowY: "auto" }}>
                    {itemOptions.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="btn btn-light w-100 text-start rounded-0 border-bottom"
                        onClick={() => pickItem(item)}
                      >
                        {item.name}
                        {item.category ? <span className="text-secondary"> · {item.category}</span> : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {analysis === "stock" && (
            <div className="mb-3" style={{ maxWidth: 220 }}>
              <label className="form-label">Umbral (0 = sin stock)</label>
              <input
                type="number"
                min="0"
                className="form-control"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
            </div>
          )}

          {analysisError && <div className="alert alert-danger">{analysisError}</div>}
          {analysisLoading ? (
            <div className="text-secondary">Cargando análisis…</div>
          ) : (analysis === "inventario" || analysis === "inventario-detalle") && inventario ? (
            <div className="vstack gap-3">
              <div className="card">
                <div className="card-body">
                  <div className="d-flex flex-wrap justify-content-between gap-2 mb-3">
                    <div className="text-secondary small">
                      {inventarioDetalle
                        ? "Cada pieza, código y lugar (depósito, obra o reparación). Lo que es solo cantidad se parte por dónde está. No entra lo tirado ni lo ya usado."
                        : "Una fila por subcategoría, con descripción y la cantidad total (depósito, obra y reparación). No entra lo tirado ni lo ya usado."}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary"
                      disabled={exportingInventario}
                      onClick={exportInventario}
                    >
                      {exportingInventario ? "Exportando…" : "Exportar Excel"}
                    </button>
                  </div>
                  <div className="row g-2 mb-3">
                    <div className="col-md-3">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">{inventarioDetalle ? "Líneas de piezas" : "Máquinas y herramientas"}</div>
                        <div className="fs-5 fw-semibold">{(inventarioDetalle ? inventario.detail_totals : inventario.totals)?.herramientas ?? 0}</div>
                      </div>
                    </div>
                    <div className="col-md-3">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">Autos</div>
                        <div className="fs-5 fw-semibold">{inventario.totals?.autos ?? 0}</div>
                      </div>
                    </div>
                    <div className="col-md-3">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">Carros</div>
                        <div className="fs-5 fw-semibold">{inventario.totals?.carros ?? 0}</div>
                      </div>
                    </div>
                    <div className="col-md-3">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">Cantidad total</div>
                        <div className="fs-5 fw-semibold">{(inventarioDetalle ? inventario.detail_totals : inventario.totals)?.cantidad ?? 0}</div>
                      </div>
                    </div>
                  </div>
                  <div className="d-flex flex-wrap gap-2 mb-3">
                    {INVENTARIO_FAMILIES.map(([key, label]) => (
                      <button
                        key={key || "all"}
                        type="button"
                        className={`btn btn-sm ${inventarioFamily === key ? "btn-primary" : "btn-outline-primary"}`}
                        onClick={() => setInventarioFamily(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <input
                    className="form-control mb-3"
                    placeholder="Buscar por nombre, código, descripción, patente, categoría o lugar…"
                    value={inventarioFilter}
                    onChange={(e) => setInventarioFilter(e.target.value)}
                  />
                  {inventarioRows.length === 0 ? (
                    <div className="app-muted">No hay nada con ese filtro.</div>
                  ) : (
                    <div className="table-responsive" style={{ maxHeight: 520, overflowY: "auto" }}>
                      <table className="table table-sm mb-0 report-table">
                        <thead>
                          {inventarioDetalle ? (
                            <tr>
                              <th>Tipo</th>
                              <th>Categoría</th>
                              <th>Subcategoría</th>
                              <th>Nombre</th>
                              <th>Descripción</th>
                              <th>Código / patente</th>
                              <th>Cant.</th>
                              <th>Dónde está</th>
                            </tr>
                          ) : (
                            <tr>
                              <th>Tipo</th>
                              <th>Categoría</th>
                              <th>Subcategoría</th>
                              <th>Descripción</th>
                              <th>Prefijo / patente</th>
                              <th>Cant. total</th>
                              <th>Dónde está</th>
                            </tr>
                          )}
                        </thead>
                        <tbody>
                          {inventarioRows.map((row, index) => (
                            <tr key={`${row.family}-${row.item_id || row.transport_id || row.code || index}-${row.unit_id || ""}-${row.place || ""}`}>
                              <td>{row.family_label}</td>
                              <td>{row.category || "—"}</td>
                              {inventarioDetalle ? (
                                <>
                                  <td>{row.subcategory || row.name}</td>
                                  <td>{row.name}</td>
                                  <td className="report-desc">{row.description || "—"}</td>
                                  <td>{row.code || "—"}</td>
                                  <td>{row.quantity}</td>
                                  <td>{row.place || "—"}</td>
                                </>
                              ) : (
                                <>
                                  <td>{row.name}</td>
                                  <td className="report-desc">{row.description || "—"}</td>
                                  <td>{row.code || "—"}</td>
                                  <td>{row.quantity}</td>
                                  <td>{row.place || "—"}</td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : analysis === "consumo" && !itemId ? (
            <div className="app-muted">Elegí un producto para ver ingresos, salidas y la estimación de restock.</div>
          ) : analysis === "consumo" && consumo ? (
            <div className="vstack gap-3">
              <div className="card">
                <div className="card-body">
                  <div className="fw-semibold mb-1">{consumo.item?.name}</div>
                  <div className="text-secondary small mb-2">
                    En depósito: {consumo.item?.depot ?? consumo.item?.stock ?? 0}
                    {" · "}
                    En total: {consumo.item?.total ?? "—"}
                    {" · "}
                    En obra: {consumo.item?.pending ?? 0}
                    {" · "}
                    {consumo.range?.from} → {consumo.range?.to}
                  </div>
                  {(consumo.item?.obras || []).length > 0 && (
                    <div className="small mb-2">
                      Obras:{" "}
                      {consumo.item.obras.map((row) => `${row.place} (${row.quantity})`).join(" · ")}
                    </div>
                  )}
                  <div className="row g-2">
                    <div className="col-md-4">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">Ingresos</div>
                        <div className="fs-5 fw-semibold">{consumo.totals?.ingresos ?? 0}</div>
                      </div>
                    </div>
                    <div className="col-md-4">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">Salidas netas</div>
                        <div className="fs-5 fw-semibold">{consumo.totals?.salidas ?? 0}</div>
                      </div>
                    </div>
                    <div className="col-md-4">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">Restock</div>
                        <div className="small">{consumo.estimate?.text}</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="row g-3">
                <div className="col-md-6">
                  <div className="card h-100">
                    <div className="card-body">
                      <h3 className="h6">Por mes</h3>
                      {(consumo.by_month || []).length === 0 ? (
                        <div className="app-muted small">Sin movimientos en el rango.</div>
                      ) : (
                        <div className="table-responsive">
                          <table className="table table-sm mb-0">
                            <thead>
                              <tr>
                                <th>Mes</th>
                                <th>Ingresos</th>
                                <th>Salidas</th>
                              </tr>
                            </thead>
                            <tbody>
                              {consumo.by_month.map((row) => (
                                <tr key={row.key}>
                                  <td>{row.key}</td>
                                  <td>{row.ingresos}</td>
                                  <td>{row.salidas}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <div className="col-md-6">
                  <div className="card h-100">
                    <div className="card-body">
                      <h3 className="h6">Por semana</h3>
                      {(consumo.by_week || []).length === 0 ? (
                        <div className="app-muted small">Sin movimientos en el rango.</div>
                      ) : (
                        <div className="table-responsive" style={{ maxHeight: 280, overflowY: "auto" }}>
                          <table className="table table-sm mb-0">
                            <thead>
                              <tr>
                                <th>Semana</th>
                                <th>Ingresos</th>
                                <th>Salidas</th>
                              </tr>
                            </thead>
                            <tbody>
                              {consumo.by_week.map((row) => (
                                <tr key={row.key}>
                                  <td>{row.key}</td>
                                  <td>{row.ingresos}</td>
                                  <td>{row.salidas}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="card-body">
                  <h3 className="h6">Últimos movimientos del rango</h3>
                  {(consumo.movements || []).length === 0 ? (
                    <div className="app-muted small">Nada en este período.</div>
                  ) : (
                    <div className="table-responsive">
                      <table className="table table-sm mb-0">
                        <thead>
                          <tr>
                            <th>Fecha</th>
                            <th>Tipo</th>
                            <th>Cantidad</th>
                            <th>Lugar</th>
                            <th>Nota</th>
                          </tr>
                        </thead>
                        <tbody>
                          {consumo.movements.map((row) => (
                            <tr key={`${row.id}-${row.kind}`}>
                              <td>{row.date ? new Date(row.date).toLocaleString("es-AR") : "—"}</td>
                              <td>{row.kind === "ingreso" ? "Ingreso" : row.action}</td>
                              <td>{row.amount}</td>
                              <td>{row.place || "—"}</td>
                              <td>{row.note || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : analysis === "movimientos" && movimientos ? (
            <div className="vstack gap-3">
              <div className="card">
                <div className="card-body">
                  <div className="text-secondary small mb-2">
                    {movimientos.range?.from} → {movimientos.range?.to}
                  </div>
                  {(movimientos.totals || []).length === 0 ? (
                    <div className="app-muted">Sin movimientos en el período.</div>
                  ) : (
                    <div className="table-responsive">
                      <table className="table mb-0">
                        <thead>
                          <tr>
                            <th>Acción</th>
                            <th>Registros</th>
                            <th>Cantidad</th>
                          </tr>
                        </thead>
                        <tbody>
                          {movimientos.totals.map((row) => (
                            <tr key={row.action}>
                              <td>{row.label}</td>
                              <td>{row.count}</td>
                              <td>{row.amount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
              <div className="card">
                <div className="card-body">
                  <h3 className="h6">Detalle</h3>
                  {(movimientos.details || []).length === 0 ? (
                    <div className="app-muted small">Sin detalle en el rango.</div>
                  ) : (
                    <div className="table-responsive" style={{ maxHeight: 420, overflowY: "auto" }}>
                      <table className="table table-sm mb-0">
                        <thead>
                          <tr>
                            <th>Fecha</th>
                            <th>Elemento</th>
                            <th>Acción</th>
                            <th>Cantidad</th>
                            <th>Lugar</th>
                            <th>Responsable</th>
                            <th>Nota</th>
                          </tr>
                        </thead>
                        <tbody>
                          {movimientos.details.map((row) => (
                            <tr key={row.id}>
                              <td>{row.date ? new Date(row.date).toLocaleString("es-AR") : "—"}</td>
                              <td>
                                <div>{row.item_name || "—"}</div>
                                {(row.pieces || []).length > 0 && (
                                  <div className="small text-secondary">
                                    {row.pieces.map((piece) => piece.code || piece.name).filter(Boolean).join(", ")}
                                  </div>
                                )}
                              </td>
                              <td>{row.label}</td>
                              <td>{row.amount}</td>
                              <td>{row.place || "—"}</td>
                              <td>{row.person || "—"}</td>
                              <td>{row.note || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : analysis === "stock" && stockBajo ? (
            <div className="vstack gap-3">
              <div className="card">
                <div className="card-body">
                  <h3 className="h6">Subcategorías</h3>
                  {(stockBajo.subcategories || stockBajo.data || []).length === 0 ? (
                    <div className="app-muted">Ninguna bajo el umbral.</div>
                  ) : (
                    <div className="table-responsive">
                      <table className="table mb-0">
                        <thead>
                          <tr>
                            <th>Subcategoría</th>
                            <th>Categoría</th>
                            <th>Depósito</th>
                            <th>Total</th>
                            <th>Estado</th>
                            <th>En obra</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(stockBajo.subcategories || stockBajo.data).map((row) => (
                            <tr key={`sub-${row.item_id || row.label}`}>
                              <td>
                                <button
                                  type="button"
                                  className="btn btn-link p-0"
                                  onClick={() => pickItem({ id: row.item_id, name: row.label })}
                                >
                                  {row.label}
                                </button>
                              </td>
                              <td>{row.category || row.subcategory || "—"}</td>
                              <td>{row.depot ?? row.amount ?? 0}</td>
                              <td>{row.total ?? "—"}</td>
                              <td>{row.status_label || "—"}</td>
                              <td>
                                {(row.obras || []).length === 0
                                  ? (row.pending ? `${row.pending}` : "—")
                                  : row.obras.map((obra) => `${obra.place} (${obra.quantity})`).join(" · ")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
              <div className="card">
                <div className="card-body">
                  <h3 className="h6">Piezas</h3>
                  {(stockBajo.pieces || []).length === 0 ? (
                    <div className="app-muted">No hay piezas fuera de depósito bajo este criterio.</div>
                  ) : (
                    <div className="table-responsive" style={{ maxHeight: 420, overflowY: "auto" }}>
                      <table className="table table-sm mb-0">
                        <thead>
                          <tr>
                            <th>Código</th>
                            <th>Pieza</th>
                            <th>Subcategoría</th>
                            <th>Estado</th>
                            <th>En obra</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stockBajo.pieces.map((row) => (
                            <tr key={`piece-${row.unit_id || row.code}`}>
                              <td>{row.code || "—"}</td>
                              <td>{row.label}</td>
                              <td>
                                <button
                                  type="button"
                                  className="btn btn-link btn-sm p-0"
                                  onClick={() => pickItem({ id: row.item_id, name: row.item_name })}
                                >
                                  {row.item_name || "—"}
                                </button>
                              </td>
                              <td>{row.status_label}</td>
                              <td>
                                {(row.obras || []).length === 0
                                  ? "—"
                                  : row.obras.map((obra) => `${obra.place} (${obra.quantity})`).join(" · ")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : analysis === "pendientes" && pendientes ? (
            <div className="vstack gap-3">
              <div className="card">
                <div className="card-body">
                  <div className="row g-2">
                    <div className="col-md-4">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">Líneas</div>
                        <div className="fs-5 fw-semibold">{pendientes.total_lines ?? 0}</div>
                      </div>
                    </div>
                    <div className="col-md-4">
                      <div className="border rounded p-2">
                        <div className="small text-secondary">Cantidad afuera</div>
                        <div className="fs-5 fw-semibold">{pendientes.total_amount ?? 0}</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="card">
                <div className="card-body">
                  <h3 className="h6">Por obra</h3>
                  {(pendientes.by_obra || []).length === 0 ? (
                    <div className="app-muted">No hay pendientes.</div>
                  ) : (
                    <div className="table-responsive">
                      <table className="table mb-0">
                        <thead>
                          <tr>
                            <th>Obra</th>
                            <th>Líneas</th>
                            <th>Cantidad</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {pendientes.by_obra.map((row) => (
                            <tr key={row.obra} className={selectedObra === row.obra ? "table-active" : ""}>
                              <td>{row.obra}</td>
                              <td>{row.lines}</td>
                              <td>{row.amount}</td>
                              <td className="text-end">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-primary"
                                  onClick={() => setSelectedObra(selectedObra === row.obra ? "" : row.obra)}
                                >
                                  {selectedObra === row.obra ? "Ocultar" : "Ver detalle"}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
              <div className="card">
                <div className="card-body">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <h3 className="h6 mb-0">
                      {selectedObra ? `Detalle · ${selectedObra}` : "Detalle (todas)"}
                    </h3>
                    {selectedObra && (
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setSelectedObra("")}>
                        Ver todas
                      </button>
                    )}
                  </div>
                  {(pendientes.data || []).length === 0 ? (
                    <div className="app-muted">Sin líneas.</div>
                  ) : (
                    <div className="table-responsive" style={{ maxHeight: 420, overflowY: "auto" }}>
                      <table className="table table-sm mb-0">
                        <thead>
                          <tr>
                            <th>Obra</th>
                            <th>Producto / pieza</th>
                            <th>Código</th>
                            <th>Cantidad</th>
                            <th>Responsable</th>
                            <th>Días</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pendientes.data.map((row, index) => (
                            <tr key={`${row.item_id}-${row.code}-${row.obra}-${index}`}>
                              <td>{row.obra}</td>
                              <td>{row.label}</td>
                              <td>{row.code || "—"}</td>
                              <td>{row.amount}</td>
                              <td>{row.person || "—"}</td>
                              <td>{row.days ?? "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}

      {tab === "alertas" && (
        <>
          <p className="text-secondary">
            Armá reportes de pendientes, rotos y/o sin stock. Los pendientes van agrupados por obra,
            subcategoría y nombre o código. Podés mandar todo en un mail o uno por subcategoría.
            El SMTP sigue en el .env.
          </p>

          <form onSubmit={handleSubmit} className="card mb-4">
            <div className="card-body">
              <div className="row g-3">
                <div className="col-md-6">
                  <label className="form-label">Nombre</label>
                  <input
                    className="form-control"
                    value={form.name}
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                    required
                  />
                </div>
                <div className="col-12">
                  <span className="form-label d-block">Qué incluye</span>
                  <div className="d-flex flex-wrap gap-3">
                    {KIND_OPTIONS.map(([value, label]) => (
                      <label key={value} className="form-check mb-0">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          checked={form.kind.includes(value)}
                          onChange={() => {
                            setForm((current) => {
                              const selected = new Set(current.kind);
                              if (selected.has(value)) {
                                if (selected.size === 1) return current;
                                selected.delete(value);
                              } else {
                                selected.add(value);
                              }
                              return {
                                ...current,
                                kind: KIND_OPTIONS.map(([key]) => key).filter((key) => selected.has(key)),
                              };
                            });
                          }}
                        />
                        <span className="form-check-label">{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="col-md-3">
                  <label className="form-label">Frecuencia</label>
                  <select
                    className="form-select"
                    value={form.frequency}
                    onChange={(event) => setForm({ ...form, frequency: event.target.value })}
                  >
                    <option value="monthly">Mensual (día 1)</option>
                    <option value="weekly">Semanal (lunes)</option>
                  </select>
                </div>
                <div className="col-md-3 d-flex flex-column justify-content-end gap-2">
                  <label className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      checked={form.combine}
                      onChange={(event) => setForm({ ...form, combine: event.target.checked })}
                    />
                    <span className="form-check-label">Un solo mail</span>
                  </label>
                  <label className="form-check">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      checked={form.enabled}
                      onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
                    />
                    <span className="form-check-label">Activo</span>
                  </label>
                </div>
              </div>

              <div className="mt-3">
                <div className="d-flex flex-wrap justify-content-between gap-2 align-items-end mb-2">
                  <label className="form-label mb-0">Subcategorías</label>
                  <input
                    className="form-control form-control-sm"
                    style={{ maxWidth: 280 }}
                    placeholder="Filtrar"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                </div>
                <div className="form-text mb-2">
                  {allSelected ? "Todas. Si marcás alguna, el reporte queda solo para esas." : `${form.item_ids.length} elegidas`}
                </div>
                <div className="border rounded p-2" style={{ maxHeight: 240, overflowY: "auto" }}>
                  {visibleItems.length === 0 ? (
                    <div className="app-muted small">No hay subcategorías con ese filtro.</div>
                  ) : visibleItems.map((item) => (
                    <label key={item.id} className="form-check mb-1">
                      <input
                        type="checkbox"
                        className="form-check-input"
                        checked={form.item_ids.includes(item.id)}
                        onChange={() => toggleItem(item.id)}
                      />
                      <span className="form-check-label">
                        {item.name}
                        {item.category ? <span className="app-muted"> · {item.category}</span> : null}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="d-flex gap-2 mt-3">
                <button className="btn btn-primary" type="submit" disabled={saving}>
                  {editingId != null ? "Guardar" : "Crear reporte"}
                </button>
                {editingId != null && (
                  <button className="btn btn-outline-secondary" type="button" onClick={cancelEdit}>
                    Cancelar
                  </button>
                )}
              </div>
            </div>
          </form>

          {loading ? (
            <div className="text-secondary">Cargando...</div>
          ) : reports.length === 0 ? (
            <div className="app-empty">No hay reportes.</div>
          ) : (
            <>
              <div className="d-md-none app-card-list">
                {reports.map((report) => (
                  <div key={report.id} className="app-mobile-card">
                    <div className="fw-semibold">{report.name}</div>
                    <div className="app-muted small mb-2">
                      {kindLabel(report.kind)}
                      {" · "}
                      {report.frequency === "weekly" ? "Semanal" : "Mensual"}
                      {" · "}
                      {report.combine ? "Un mail" : "Uno por subcategoría"}
                      {" · "}
                      {report.enabled ? "Activo" : "Apagado"}
                    </div>
                    <div className="small mb-2">Último envío: {formatLastSent(report.last_sent)}</div>
                    <div className="d-flex flex-wrap gap-2">
                      <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => startEdit(report)}>
                        Editar
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary"
                        disabled={sendingId === report.id}
                        onClick={() => sendNow(report)}
                      >
                        Enviar ahora
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => remove(report)}>
                        Borrar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="table-responsive d-none d-md-block">
                <table className="table app-table mb-0">
                  <thead>
                    <tr>
                      <th>Nombre</th>
                      <th>Tipo</th>
                      <th>Frecuencia</th>
                      <th>Mails</th>
                      <th>Subcategorías</th>
                      <th>Último envío</th>
                      <th className="text-end">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((report) => (
                      <tr key={report.id} className={report.enabled ? "" : "text-secondary"}>
                        <td>{report.name}</td>
                        <td>{kindLabel(report.kind)}</td>
                        <td>{report.frequency === "weekly" ? "Semanal" : "Mensual"}</td>
                        <td>{report.combine ? "Uno solo" : "Por subcategoría"}</td>
                        <td>{report.item_ids?.length ? report.item_ids.length : "Todas"}</td>
                        <td>{formatLastSent(report.last_sent)}</td>
                        <td className="text-end">
                          <button type="button" className="btn btn-sm btn-outline-primary me-2" onClick={() => startEdit(report)}>
                            Editar
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary me-2"
                            disabled={sendingId === report.id}
                            onClick={() => sendNow(report)}
                          >
                            Enviar ahora
                          </button>
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => remove(report)}>
                            Borrar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      <FeedbackModal
        open={Boolean(feedback)}
        type={feedback?.type}
        message={feedback?.message}
        onClose={() => setFeedback(null)}
      />
    </Dashboard>
  );
};

export default ReportesPage;
