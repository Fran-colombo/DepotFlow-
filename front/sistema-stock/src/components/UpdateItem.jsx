import { useEffect, useState } from "react";
import { addPiece, createItem, updateItem, updateItemCounting, updateItemProfile, getItems, getItemById, getItemUnits, suggestPrefix, retirarItem } from "../api/items";
import IdentidadHerramienta, { identidadCompleta, identidadFaltaMensaje, identidadPayload, pideFicha } from "./IdentidadHerramienta";
import { getCategories } from "../api/categories";
import { getObras } from "../api/obras";
import ObraPicker from "./ObraPicker";
import CategoryPicker from "./CategoryPicker";
import PersonPicker from "./PersonPicker";
import { getSheds, getShedById } from "../api/sheds";
import { getZones } from "../api/zones";
import { printLabels } from "./printLabels";
import FeedbackModal from "./FeedbackModal";
import CodePreview from "./CodePreview";
import { cleanPrefix, prefixProblem, useCodePreview } from "./pieceCodes";
import { todayKey } from "./ViajeModal";
import useAuth from "../hooks/useAuth";
import NumberInput from "./NumberInput";

const UpdateItemModal = ({
  isOpen,
  onClose,
  refreshItems,
  mode = "create",
  itemId = null,
}) => {
  const { role } = useAuth();
  const isAdmin = role === "admin" || role === "sysadmin";
  const [items, setItems] = useState([]);
  const [lockedItem, setLockedItem] = useState(null);
  const [sheds, setSheds] = useState([]);
  const [zones, setZones] = useState([]);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [categories, setCategories] = useState([]);
  const [obras, setObras] = useState([]);
  const [stockRevision, setStockRevision] = useState(0);
  const [showRetire, setShowRetire] = useState(false);
  const [retireCode, setRetireCode] = useState("");
  const [retireAmount, setRetireAmount] = useState("");
  const [retirePlace, setRetirePlace] = useState("");
  const [retirePerson, setRetirePerson] = useState("");
  const [retireInShed, setRetireInShed] = useState(false);
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    quantity: 1,
    category: "",
    shed_id: "",
    zone_id: "",
    quantityOnly: false,
    innerQuantity: false,
    aliases: "",
  });
  const [createdLabels, setCreatedLabels] = useState(null);
  const [createStep, setCreateStep] = useState("form");
  const [createdSub, setCreatedSub] = useState(null);
  const [prefix, setPrefix] = useState("");
  const [prefixTouched, setPrefixTouched] = useState(false);
  const [pieceCode, setPieceCode] = useState("");
  const [pieceName, setPieceName] = useState("");
  const [pieceMarca, setPieceMarca] = useState("");
  const [pieceCodigo, setPieceCodigo] = useState("");
  const [pieceIdentityStatus, setPieceIdentityStatus] = useState("identificada");
  const [pieceExtras, setPieceExtras] = useState([]);
  const [pieceNote, setPieceNote] = useState("");
  const [pieceDescription, setPieceDescription] = useState("");
  const [pieceBroken, setPieceBroken] = useState(false);
  const [pieceDamage, setPieceDamage] = useState("");
  const [pieceRepair, setPieceRepair] = useState("");
  const [pieceContent, setPieceContent] = useState("");
  const [addedCodes, setAddedCodes] = useState([]);
  const [countingMode, setCountingMode] = useState("quantity");
  const [countingPrefix, setCountingPrefix] = useState("");
  const [countingNotice, setCountingNotice] = useState("");
  const [updateData, setUpdateData] = useState({
    item_id: "",
    quantity: 1,
    action: "add",
    codesText: "",
    zone_id: "",
    stock_entry: "ingreso",
    entry_note: "",
    entry_person: "",
    occurredAt: todayKey(),
  });
  const [createEntry, setCreateEntry] = useState({
    stock_entry: "ingreso",
    entry_note: "",
    entry_person: "",
    occurredAt: todayKey(),
  });
  const [newPieces, setNewPieces] = useState([]);
  const [existingPieces, setExistingPieces] = useState([]);
  const [savedNames, setSavedNames] = useState({});
  const [savedIdentidad, setSavedIdentidad] = useState({});
  const [aliasesText, setAliasesText] = useState("");
  const [aliasesSaved, setAliasesSaved] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileDescription, setProfileDescription] = useState("");
  const [profileSaved, setProfileSaved] = useState({ name: "", description: "", aliases: "" });
  const [savedQuantities, setSavedQuantities] = useState({});

  const isLockedToItem = mode === "update" && itemId != null;

  useEffect(() => {
    if (!isOpen) return;

    setError("");
    setSearchTerm("");
    setLockedItem(null);
    setFormData({
      name: "",
      description: "",
      quantity: 1,
      category: "",
      shed_id: "",
      zone_id: "",
      quantityOnly: false,
      innerQuantity: false,
      aliases: "",
    });
    setCreatedLabels(null);
    setCreateStep("form");
    setCreatedSub(null);
    setPrefix("");
    setPrefixTouched(false);
    setPieceCode("");
    setPieceName("");
    setPieceMarca("");
    setPieceCodigo("");
    setPieceExtras([]);
    setPieceNote("");
    setPieceDescription("");
    setPieceBroken(false);
    setPieceDamage("");
    setPieceRepair("");
    setPieceContent("");
    setAddedCodes([]);
    setShowRetire(false);
    setUpdateData({
      item_id: itemId != null ? Number(itemId) : "",
      quantity: 1,
      action: "add",
      codesText: "",
      zone_id: "",
      stock_entry: "ingreso",
      entry_note: "",
      entry_person: "",
      occurredAt: todayKey(),
    });
    setCreateEntry({
      stock_entry: "ingreso",
      entry_note: "",
      entry_person: "",
      occurredAt: todayKey(),
    });
    setNewPieces([]);
    setExistingPieces([]);
    setSavedNames({});
    setSavedQuantities({});
    getCategories()
      .then((data) => {
        const list = Array.isArray(data) ? data : [];
        setCategories(list);
        if (list.length > 0) {
          setFormData((prev) => ({
            ...prev,
            category: prev.category || list[0].name,
          }));
        }
      })
      .catch((err) => console.error("Error cargando categorías:", err));

    if (mode === "create") {
      getSheds()
        .then((shedsData) => {
          setSheds(shedsData);
          if (shedsData.length > 0) {
            setFormData((prev) => ({
              ...prev,
              shed_id: shedsData[0].id,
            }));
          }
        })
        .catch((err) => console.error("Error cargando galpones:", err));
    }
  }, [isOpen, mode, itemId]);

  useEffect(() => {
    const loadZones = async () => {
      if (!isOpen || mode !== "create" || !formData.shed_id) {
        setZones([]);
        return;
      }
      try {
        const zonesData = await getZones(formData.shed_id);
        setZones(zonesData);
        setFormData((prev) => ({
          ...prev,
          zone_id: zonesData.some((z) => Number(z.id) === Number(prev.zone_id))
            ? prev.zone_id
            : zonesData[0]?.id || "",
        }));
      } catch (err) {
        console.error("Error cargando zonas:", err);
        setZones([]);
      }
    };
    loadZones();
  }, [formData.shed_id, isOpen, mode]);

  useEffect(() => {
    if (!isOpen || mode !== "update") return;

    setIsLoading(true);

    if (itemId != null) {
      getItemById(itemId)
        .then((res) => {
          setLockedItem(res.item || res);
          setUpdateData((prev) => ({ ...prev, item_id: Number(itemId) }));
        })
        .catch((err) => {
          console.error("Error cargando ítem:", err);
          setError("No se pudo cargar el producto");
        })
        .finally(() => setIsLoading(false));
      return;
    }

    getItems()
      .then(async (res) => {
        const itemsWithShedName = await Promise.all(
          (res.data || []).map(async (item) => {
            try {
              const shed = await getShedById(item.shed_id);
              return {
                ...item,
                shedName: shed?.name || "Sin galpón",
              };
            } catch {
              return { ...item, shedName: "Sin galpón" };
            }
          })
        );
        setItems(itemsWithShedName);
      })
      .catch((err) => {
        console.error("Error cargando items:", err);
      })
      .finally(() => setIsLoading(false));
  }, [isOpen, mode, itemId]);

  useEffect(() => {
    if (!error) return;
    const timeout = setTimeout(() => setError(""), 5000);
    return () => clearTimeout(timeout);
  }, [error]);

  const selectedUpdateItem = isLockedToItem
    ? lockedItem
    : items.find((item) => item.id === updateData.item_id);
  const updateTracksUnits = Boolean(selectedUpdateItem?.track_units);
  const updateInner = Boolean(selectedUpdateItem?.inner_quantity);
  const currentCounting = !updateTracksUnits ? "quantity" : updateInner ? "inner" : "units";
  const stockZones = (Array.isArray(selectedUpdateItem?.depot_zones) ? selectedUpdateItem.depot_zones : [])
    .filter((row) => Number(row.quantity) > 0);
  const askStockZone = !updateTracksUnits && updateData.action === "add" && stockZones.length > 1;

  useEffect(() => {
    if (!selectedUpdateItem) return;
    setCountingMode(currentCounting);
    setCountingPrefix(selectedUpdateItem.code_prefix || "");
    setUpdateData((prev) => {
      const zones = (Array.isArray(selectedUpdateItem.depot_zones) ? selectedUpdateItem.depot_zones : [])
        .filter((row) => Number(row.quantity) > 0);
      const nextZone = zones.some((row) => Number(row.zone_id) === Number(prev.zone_id))
        ? prev.zone_id
        : (selectedUpdateItem.zone_id || zones[0]?.zone_id || "");
      return prev.zone_id === nextZone ? prev : { ...prev, zone_id: nextZone };
    });
  }, [selectedUpdateItem, currentCounting]);

  useEffect(() => {
    const name = selectedUpdateItem?.name || "";
    const description = selectedUpdateItem?.description || "";
    const aliases = selectedUpdateItem?.aliases || "";
    setProfileName(name);
    setProfileDescription(description);
    setAliasesText(aliases);
    setAliasesSaved(aliases);
    setProfileSaved({ name, description, aliases });
  }, [selectedUpdateItem?.id, selectedUpdateItem?.name, selectedUpdateItem?.description, selectedUpdateItem?.aliases]);

  const profileDirty = selectedUpdateItem && (
    profileName.trim() !== (profileSaved.name || "").trim()
    || (profileDescription || "").trim() !== (profileSaved.description || "").trim()
    || aliasesText.trim() !== (profileSaved.aliases || "").trim()
  );

  const saveProfile = async () => {
    if (!selectedUpdateItem?.id || isLoading) return;
    const name = profileName.trim();
    if (!name) {
      setError("El nombre no puede estar vacío");
      return;
    }
    setIsLoading(true);
    setError("");
    try {
      const saved = await updateItemProfile(selectedUpdateItem.id, {
        name,
        description: profileDescription,
        aliases: aliasesText.trim(),
      });
      const next = {
        name: saved?.name || name,
        description: saved?.description || "",
        aliases: saved?.aliases || "",
      };
      setProfileName(next.name);
      setProfileDescription(next.description);
      setAliasesText(next.aliases);
      setAliasesSaved(next.aliases);
      setProfileSaved(next);
      setItems((prev) => prev.map((item) => (
        item.id === selectedUpdateItem.id ? { ...item, ...next } : item
      )));
      setLockedItem((prev) => (
        prev?.id === selectedUpdateItem.id ? { ...prev, ...next } : prev
      ));
      refreshItems?.();
    } catch (err) {
      setError(err.message || "No se pudo guardar la subcategoría");
    } finally {
      setIsLoading(false);
    }
  };

  const pickCounting = (mode) => {
    setCountingMode(mode);
    setCountingNotice("");
    if (currentCounting === "quantity" && mode !== "quantity" && !countingPrefix && selectedUpdateItem?.name) {
      suggestPrefix(selectedUpdateItem.name)
        .then((data) => setCountingPrefix(data.prefix || ""))
        .catch(() => {});
    }
  };

  const saveCounting = async () => {
    if (!selectedUpdateItem?.id || countingMode === currentCounting) return;
    setIsLoading(true);
    setError("");
    setCountingNotice("");
    try {
      const updated = await updateItemCounting(selectedUpdateItem.id, {
        mode: countingMode,
        prefix: countingPrefix.trim() || undefined,
      });
      const patch = (item) => (item && item.id === updated.id ? { ...item, ...updated } : item);
      setItems((prev) => prev.map(patch));
      setLockedItem((prev) => patch(prev));
      setCountingNotice("Quedó actualizado cómo se cuenta.");
      refreshItems?.();
    } catch (err) {
      setError(err.message || "No se pudo cambiar cómo se cuenta");
    } finally {
      setIsLoading(false);
    }
  };

  const depotNow = selectedUpdateItem?.actualAmount ?? 0;
  const countingHelp = countingMode === currentCounting
    ? "Así se cuenta ahora."
    : currentCounting === "quantity" && countingMode === "units"
      ? (depotNow > 0
        ? `Los ${depotNow} en depósito pasan a ser ${depotNow} códigos de a 1.`
        : "Queda lista para cargar códigos. Ahora no hay stock en depósito.")
      : currentCounting === "quantity" && countingMode === "inner"
        ? (depotNow > 0
          ? `Los ${depotNow} en depósito quedan en un solo código.`
          : "Queda lista para cargar un código con cantidad adentro.")
        : currentCounting === "units" && countingMode === "inner"
          ? "Cada código sigue en 1. Después se carga cuántos hay adentro."
          : currentCounting === "inner" && countingMode === "units"
            ? "Pasa a un código por pieza solo si cada código tiene 1."
            : "El stock pasa a ser la suma de lo que hay en depósito y se borran los códigos. El historial queda en la subcategoría.";

  useEffect(() => {
    if (!isOpen || mode !== "create" || formData.quantityOnly || prefixTouched || createStep !== "form") {
      return;
    }
    const name = formData.name.trim();
    if (!name) {
      setPrefix("");
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      suggestPrefix(name)
        .then((data) => {
          if (!cancelled) setPrefix(data.prefix || "");
        })
        .catch(() => {
          if (!cancelled) setPrefix("");
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, mode, formData.name, formData.quantityOnly, prefixTouched, createStep]);

  useEffect(() => {
    if (!isOpen || mode !== "update") return;
    let cancelled = false;
    getObras()
      .then((data) => {
        if (!cancelled) setObras(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setObras([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, mode]);

  useEffect(() => {
    setNewPieces([]);
  }, [selectedUpdateItem?.id]);

  useEffect(() => {
    if (!isOpen || mode !== "update" || !updateTracksUnits || updateInner || updateData.action !== "add") {
      return;
    }
    const typed = parseInt(updateData.quantity, 10);
    if (!typed || typed < 1) {
      return;
    }
    const base = selectedUpdateItem?.code_prefix || "";
    setNewPieces((prev) =>
      Array.from({ length: typed }, (_, index) => ({
        prefix: prev[index]?.prefix ?? base,
        name: prev[index]?.name || "",
        marca: prev[index]?.marca || "",
        codigo: prev[index]?.codigo || "",
        identity_status: prev[index]?.identity_status || "identificada",
        extras: prev[index]?.extras || [],
        quantity: prev[index]?.quantity || "",
      }))
    );
  }, [isOpen, mode, updateTracksUnits, updateInner, updateData.action, updateData.quantity, selectedUpdateItem?.id, selectedUpdateItem?.code_prefix]);

  const newPieceCodes = useCodePreview(newPieces.map((piece) => piece.prefix));
  const createPieceCode = useCodePreview(
    mode === "create" && createStep === "piece" ? [pieceCode] : [],
    addedCodes.length
  )[0] || "";

  useEffect(() => {
    if (!isOpen || mode !== "update" || !updateTracksUnits || !selectedUpdateItem?.id) {
      setExistingPieces([]);
      setSavedNames({});
      setSavedIdentidad({});
      setSavedQuantities({});
      return;
    }
    let cancelled = false;
    getItemUnits(selectedUpdateItem.id, "all")
      .then((data) => {
        if (cancelled) return;
        const units = Array.isArray(data?.units) ? data.units : [];
        const list = units.map((unit) => ({
          id: unit.id,
          code: unit.code,
          name: unit.name || "",
          marca: unit.marca || "",
          codigo: unit.codigo_fabricante || "",
          identity_status: unit.identity_status || (unit.marca && unit.codigo_fabricante ? "identificada" : "identificada"),
          extras: unit.datos_extra || [],
          status: unit.status || "",
          status_label: unit.status_label || "",
          quantity: unit.quantity ?? 1,
        }));
        setExistingPieces(list);
        setSavedNames(Object.fromEntries(list.map((unit) => [unit.id, unit.name])));
        setSavedIdentidad(Object.fromEntries(list.map((unit) => [unit.id, { marca: unit.marca, codigo: unit.codigo, extras: unit.extras, identity_status: unit.identity_status }])));
        setSavedQuantities(Object.fromEntries(list.map((unit) => [unit.id, unit.quantity])));
      })
      .catch(() => {
        if (!cancelled) {
          setExistingPieces([]);
          setSavedNames({});
          setSavedIdentidad({});
          setSavedQuantities({});
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, updateTracksUnits, selectedUpdateItem?.id, stockRevision]);

  const fichaActual = pideFicha({
    category: selectedUpdateItem?.category || createdSub?.category || formData.category,
    is_repairable: selectedUpdateItem?.is_repairable ?? createdSub?.is_repairable,
    is_consumable: selectedUpdateItem?.is_consumable ?? createdSub?.is_consumable,
    inner_quantity: updateInner || createdSub?.inner_quantity,
  });

  const changedNames = () => {
    const renames = [];
    for (const piece of existingPieces) {
      const next = (piece.name || "").trim();
      const previous = savedNames[piece.id] || "";
      const before = savedIdentidad[piece.id] || { marca: "", codigo: "", extras: [] };
      const identityChanged = (piece.marca || "") !== (before.marca || "")
        || (piece.codigo || "") !== (before.codigo || "")
        || JSON.stringify(piece.extras || []) !== JSON.stringify(before.extras || []);
      if (next === previous && !identityChanged) continue;
      if (!next) {
        setFeedback({ type: "error", message: "El nombre de la pieza es obligatorio" });
        return null;
      }
      if (fichaActual && !identidadCompleta(piece)) {
        setFeedback({
          type: "error",
          message: identidadFaltaMensaje(piece) || "Completá la identidad de la pieza",
        });
        return null;
      }
      renames.push({
        id: piece.id,
        name: next,
        ...(fichaActual ? identidadPayload(piece) : {}),
      });
    }
    return renames;
  };

  const saveNames = async () => {
    if (!selectedUpdateItem?.id) return;
    setError("");
    const renames = changedNames();
    if (renames === null) return;
    if (!renames.length) {
      setError("No hay nombres para guardar");
      return;
    }
    setIsLoading(true);
    try {
      await updateItem(selectedUpdateItem.id, {
        quantity: 0,
        action: "add",
        renames,
      });
      setSavedNames((prev) => {
        const next = { ...prev };
        renames.forEach((row) => {
          next[row.id] = row.name;
        });
        return next;
      });
      setSavedIdentidad((prev) => {
        const next = { ...prev };
        renames.forEach((row) => {
          const piece = existingPieces.find((item) => item.id === row.id);
          if (piece) next[row.id] = { marca: piece.marca || "", codigo: piece.codigo || "", extras: piece.extras || [] };
        });
        return next;
      });
      refreshItems?.();
    } catch (err) {
      const message = err.message || "No se pudieron guardar los nombres";
      setFeedback({ type: "error", message });
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  const entryMeta = (source) => ({
    stock_entry: source.stock_entry || "ingreso",
    entry_note: source.entry_note || undefined,
    entry_person: source.entry_person || undefined,
    ...((source.stock_entry || "ingreso") === "ingreso" && source.occurredAt
      ? { occurredAt: source.occurredAt }
      : {}),
  });

  const saveContents = async () => {
    if (!selectedUpdateItem?.id) return;
    setError("");
    const contents = [];
    for (const piece of existingPieces) {
      const next = parseInt(piece.quantity, 10);
      if (piece.quantity === "" || Number.isNaN(next) || next < 0) {
        setError("Indicá la cantidad de cada código");
        return;
      }
      if (next === savedQuantities[piece.id]) continue;
      contents.push({ id: piece.id, quantity: next });
    }
    if (!contents.length) {
      setError("No hay cantidades para guardar");
      return;
    }
    setIsLoading(true);
    try {
      await updateItem(selectedUpdateItem.id, {
        quantity: 0,
        action: "add",
        contents,
        ...entryMeta(updateData),
      });
      setSavedQuantities((prev) => {
        const next = { ...prev };
        contents.forEach((row) => {
          next[row.id] = row.quantity;
        });
        return next;
      });
      refreshItems?.();
      setStockRevision((value) => value + 1);
    } catch (err) {
      setError(err.message || "No se pudieron guardar las cantidades");
    } finally {
      setIsLoading(false);
    }
  };

  const retireUsedInShed = Boolean(selectedUpdateItem?.is_consumable) && retireInShed;

  const handleStockRetire = async () => {
    if (!selectedUpdateItem?.id) return;
    const onePiece = updateTracksUnits && !updateInner;
    const amount = onePiece ? 1 : parseInt(retireAmount, 10);
    const inShed = retireUsedInShed;
    if (!inShed && !retirePlace.trim()) {
      setError("Elegí una obra");
      return;
    }
    if (!retirePerson.trim()) {
      setError(inShed ? "Indicá quién lo usó" : "Indicá quién lo retira");
      return;
    }
    if (!amount || amount < 1) {
      setError(selectedUpdateItem.unit === "metro" ? "Indicá cuántos metros" : "La cantidad tiene que ser mayor a 0");
      return;
    }
    if ((updateTracksUnits || updateInner) && !retireCode) {
      setError("Elegí el código");
      return;
    }
    setIsLoading(true);
    setError("");
    try {
      await retirarItem({
        itemId: selectedUpdateItem.id,
        amount,
        place: inShed ? "" : retirePlace.trim(),
        personWhoTook: retirePerson.trim(),
        ...((updateTracksUnits || updateInner) ? { codes: [retireCode] } : {}),
        noReturn: Boolean(selectedUpdateItem.is_consumable),
        ...(inShed ? { inShed: true } : {}),
      });
      setRetireAmount("");
      setRetirePerson("");
      refreshItems?.();
      setStockRevision((value) => value + 1);
      setFeedback({ type: "success", message: inShed ? "Quedó como usado en el galpón." : "Se retiró." });
    } catch (err) {
      setFeedback({ type: "error", message: err.message || "No se pudo retirar" });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setIsLoading(true);

    try {
      if (mode === "create") {
        if (createStep === "piece") {
          const typeProblem = prefixProblem(pieceCode);
          if (!createdSub?.id || typeProblem) {
            setError(typeProblem || "Falta el tipo de la pieza");
            setIsLoading(false);
            return;
          }
          if (!pieceName.trim()) {
            setError("El nombre de la pieza es obligatorio");
            setIsLoading(false);
            return;
          }
          const inside = parseInt(pieceContent, 10);
          if (createdSub?.inner_quantity && (!inside || inside < 1)) {
            setError("Indicá cuántos hay adentro");
            setIsLoading(false);
            return;
          }
          const pieceIdentity = {
            name: pieceName,
            marca: pieceMarca,
            codigo: pieceCodigo,
            extras: pieceExtras,
            identity_status: pieceIdentityStatus,
          };
          if (pideFicha(createdSub) && !identidadCompleta(pieceIdentity)) {
            setFeedback({
              type: "error",
              message: identidadFaltaMensaje(pieceIdentity) || "Completá la identidad de la pieza",
            });
            setIsLoading(false);
            return;
          }
          const updated = await addPiece(createdSub.id, {
            prefix: cleanPrefix(pieceCode),
            name: pieceName.trim(),
            description: pieceDescription.trim(),
            observation: pieceNote.trim(),
            is_broken: pieceBroken,
            damage_note: pieceBroken ? pieceDamage.trim() : "",
            repair_note: pieceBroken ? pieceRepair.trim() : "",
            ...(createdSub?.inner_quantity ? { quantity: inside } : {}),
            ...(pideFicha(createdSub) ? identidadPayload({ marca: pieceMarca, codigo: pieceCodigo, extras: pieceExtras, identity_status: pieceIdentityStatus }) : {}),
          });
          const saved = updated?.code || createPieceCode;
          setAddedCodes((prev) => [...prev, saved]);
          setPieceName("");
          setPieceMarca("");
          setPieceCodigo("");
          setPieceExtras([]);
          setPieceNote("");
    setPieceDescription("");
          setPieceBroken(false);
          setPieceDamage("");
          setPieceRepair("");
          setPieceContent("");
          setCreateStep("ask");
          refreshItems?.();
          return;
        }
        if (!formData.name || !formData.category || !formData.shed_id || !formData.zone_id) {
          setError("Nombre, categoría, depósito y zona son obligatorios");
          setIsLoading(false);
          return;
        }
        if (!formData.quantityOnly && !prefix.trim()) {
          setError("El prefijo es una letra, por ejemplo H");
          setIsLoading(false);
          return;
        }
        const markedInner = !formData.quantityOnly && Boolean(formData.innerQuantity);
        const typedQuantity = parseInt(formData.quantity, 10);
        if (formData.quantityOnly && (!typedQuantity || typedQuantity < 1)) {
          setError("La cantidad tiene que ser mayor a 0");
          setIsLoading(false);
          return;
        }
        const created = await createItem({
          name: formData.name,
          description: formData.description,
          aliases: formData.aliases,
          quantity: formData.quantityOnly ? typedQuantity : 0,
          category: formData.category,
          shed_id: Number(formData.shed_id),
          zone_id: Number(formData.zone_id),
          track_units: !formData.quantityOnly,
          inner_quantity: markedInner,
          code_prefix: formData.quantityOnly ? undefined : prefix.trim(),
          ...(formData.quantityOnly ? entryMeta(createEntry) : {}),
        });
        refreshItems?.();
        if (formData.quantityOnly) {
          onClose();
          return;
        }
        setCreatedSub({
          ...created,
          inner_quantity: Boolean(created?.inner_quantity),
        });
        setCreateStep("ask");
        return;
      } else {
        if (updateInner) {
          const renames = changedNames();
          if (renames === null) {
            setIsLoading(false);
            return;
          }
          const contents = [];
          for (const piece of existingPieces) {
            const next = parseInt(piece.quantity, 10);
            if (piece.quantity === "" || Number.isNaN(next) || next < 0) {
              setError("Indicá la cantidad de cada código");
              setIsLoading(false);
              return;
            }
            if (next !== savedQuantities[piece.id]) contents.push({ id: piece.id, quantity: next });
          }
          const boxes = [];
          for (const box of newPieces) {
            const boxName = (box?.name || "").trim();
            const boxRaw = String(box?.quantity ?? "").trim();
            const boxPrefix = (box?.prefix || "").trim();
            if (!boxName && !boxRaw && !boxPrefix) continue;
            const inside = parseInt(boxRaw, 10);
            const typeProblem = prefixProblem(box?.prefix);
            if (typeProblem || !boxName || !inside || inside < 1) {
              setError(typeProblem || "Cada código nuevo necesita tipo, nombre y cuántos hay adentro");
              setIsLoading(false);
              return;
            }
            boxes.push({
              prefix: cleanPrefix(box.prefix),
              name: boxName,
              quantity: inside,
            });
          }
          if (!boxes.length && !contents.length && !renames.length) {
            setError("Cambiá la cantidad de un código o agregá al menos uno nuevo");
            setIsLoading(false);
            return;
          }
          const totalInside = boxes.reduce((sum, box) => sum + box.quantity, 0);
          const updated = await updateItem(updateData.item_id, {
            quantity: boxes.length ? totalInside : 0,
            action: "add",
            ...(boxes.length ? { piece_names: boxes } : {}),
            ...(contents.length ? { contents } : {}),
            ...(renames.length ? { renames } : {}),
            ...((boxes.length || contents.length) ? entryMeta(updateData) : {}),
          });
          refreshItems?.();
          setStockRevision((value) => value + 1);
          if (boxes.length) {
            setCreatedLabels({
              name: selectedUpdateItem?.name || "Artículo",
              codes: updated?.codes?.length ? updated.codes : newPieceCodes.slice(0, boxes.length),
              category: selectedUpdateItem?.category || "",
            });
            return;
          }
          onClose();
          return;
        }
        const { item_id, action } = updateData;
        const quantity = parseInt(updateData.quantity, 10);
        if (!item_id || !action || !quantity || quantity < 1) {
          setError("La cantidad tiene que ser mayor a 0");
          setIsLoading(false);
          return;
        }
        const renames = changedNames();
        if (renames === null) {
          setIsLoading(false);
          return;
        }
        if (updateTracksUnits && action === "add") {
          const typeProblem = newPieces.map((piece) => prefixProblem(piece.prefix)).find(Boolean);
          const incompleteIdentity = fichaActual
            ? newPieces.find((piece) => !identidadCompleta(piece))
            : null;
          if (newPieces.length !== quantity || typeProblem || newPieces.some((piece) => !piece.name.trim()) || incompleteIdentity) {
            const message = typeProblem
              || (incompleteIdentity ? (identidadFaltaMensaje(incompleteIdentity) || "Completá la identidad de la pieza") : "")
              || (newPieces.some((piece) => !piece.name.trim()) ? "El nombre de la pieza es obligatorio" : "")
              || "Cada pieza nueva necesita un tipo y un nombre";
            setFeedback({ type: "error", message });
            setIsLoading(false);
            return;
          }
          const updated = await updateItem(updateData.item_id, {
            quantity,
            action,
            piece_names: newPieces.map((piece) => ({
              prefix: cleanPrefix(piece.prefix),
              name: piece.name.trim(),
              ...(fichaActual ? identidadPayload(piece) : {}),
            })),
            ...(renames.length ? { renames } : {}),
            ...entryMeta(updateData),
          });
          refreshItems?.();
          setCreatedLabels({
            name: selectedUpdateItem?.name || "Artículo",
            codes: updated?.codes?.length ? updated.codes : newPieceCodes,
            category: selectedUpdateItem?.category || "",
          });
          return;
        }
        if (askStockZone && !updateData.zone_id) {
          setError("Elegí en qué zona agregar el stock");
          setIsLoading(false);
          return;
        }
        const typedCodes = (updateData.codesText || "")
          .split(/[\s,;]+/)
          .map((code) => code.trim())
          .filter(Boolean);
        const updated = await updateItem(updateData.item_id, {
          quantity: updateData.quantity,
          action: updateData.action,
          ...(updateTracksUnits && typedCodes.length ? { codes: typedCodes } : {}),
          ...(renames.length ? { renames } : {}),
          ...(askStockZone || updateData.zone_id ? { zone_id: Number(updateData.zone_id) } : {}),
          ...(action === "add" ? entryMeta(updateData) : {}),
        });
        refreshItems?.();
        if (updated?.codes?.length && action === "add") {
          setCreatedLabels({
            name: selectedUpdateItem?.name || "Artículo",
            codes: updated.codes,
            category: selectedUpdateItem?.category || "",
          });
          return;
        }
      }
      onClose();
    } catch (err) {
      const message = err.message || "Error al procesar la operación";
      setFeedback({ type: "error", message });
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  const startPiece = () => {
    if (!createdSub?.code_prefix) return;
    setError("");
    setPieceCode((prev) => prev || createdSub.code_prefix);
    setPieceName("");
    setPieceMarca("");
    setPieceCodigo("");
    setPieceExtras([]);
    setPieceNote("");
    setPieceDescription("");
    setPieceBroken(false);
    setPieceDamage("");
    setPieceRepair("");
    setCreateStep("piece");
  };

  const finishCreate = () => {
    if (addedCodes.length) {
      setCreatedLabels({
        name: createdSub?.name || formData.name,
        codes: addedCodes,
        category: createdSub?.category || formData.category,
      });
      return;
    }
    onClose();
  };

  if (!isOpen) return null;

  return (
    <>
    <div
      className="modal show d-block fade"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0,0,0,0.5)" }}
    >
      <div
        className="modal-dialog modal-dialog-centered modal-dialog-scrollable mx-auto"
        style={{ width: "min(600px, calc(100vw - 1rem))", maxWidth: "100%", margin: "0.5rem auto" }}
      >
        <div
          className="modal-content border-0 shadow-lg"
          style={{
            background: "#ffffff",
            border: "1px solid #339af0",
            borderRadius: "1rem",
            boxShadow: "0 0 30px rgba(51, 154, 240, 0.3)",
            color: "#1c1c1c",
          }}
        >
          <div
            className="modal-header"
            style={{
              backgroundColor: "#228be6",
              color: "white",
              borderTopLeftRadius: "1rem",
              borderTopRightRadius: "1rem",
            }}
          >
            <h5 className="modal-title">
              <i className="bi bi-box-seam me-2"></i>
              {mode === "create"
                ? createStep === "form"
                  ? "Nueva subcategoría"
                  : "Agregar pieza"
                : "Actualizar stock"}
            </h5>
            <button
              type="button"
              className="btn-close btn-close-white"
              onClick={onClose}
            ></button>
          </div>

          <div className="modal-body px-4 py-3" style={{ overflowY: "auto" }}>
            {createdLabels ? (
              <div>
                <p>
                  Quedaron {createdLabels.codes.length} código
                  {createdLabels.codes.length === 1 ? "" : "s"} para etiquetar{" "}
                  <strong>{createdLabels.name}</strong>.
                </p>
                <p className="fw-semibold">
                  {createdLabels.codes[0]}
                  {createdLabels.codes.length > 1
                    ? ` a ${createdLabels.codes[createdLabels.codes.length - 1]}`
                    : ""}
                </p>
                <div className="d-flex justify-content-end gap-2">
                  <button
                    type="button"
                    className="btn btn-outline-primary"
                    onClick={() => printLabels(createdLabels.name, createdLabels.codes, createdLabels.category)}
                  >
                    Imprimir etiquetas
                  </button>
                  <button type="button" className="btn btn-primary" onClick={onClose}>
                    Listo
                  </button>
                </div>
              </div>
            ) : (
            <>
            {error && <div className="alert alert-danger text-center">{error}</div>}

            {mode === "create" && createStep === "ask" ? (
              <div>
                <p className="mb-2">
                  {addedCodes.length === 0 ? (
                    <>
                      <strong>{createdSub?.name}</strong> quedó en 0 en depósito.
                    </>
                  ) : (
                    <>
                      Se agregó <strong>{addedCodes[addedCodes.length - 1]}</strong>. Hay{" "}
                      {addedCodes.length} en depósito.
                    </>
                  )}
                </p>
                <p>¿Agregar {addedCodes.length === 0 ? "una pieza" : "otra"}?</p>
                <div className="d-flex justify-content-end gap-2">
                  <button type="button" className="btn btn-outline-secondary" onClick={finishCreate}>
                    No
                  </button>
                  <button type="button" className="btn btn-primary" onClick={startPiece} disabled={isLoading}>
                    Sí
                  </button>
                </div>
              </div>
            ) : (
            <form onSubmit={handleSubmit}>
              {mode === "create" && createStep === "piece" ? (
                <>
                  <div className="mb-3 text-truncate">
                    <span className="fw-semibold">{createdSub?.name}</span>
                    <span className="text-secondary"> · {createdSub?.category || formData.category}</span>
                  </div>
                  <div className="mb-3">
                    <label className="form-label fw-bold" htmlFor="piece-code">Tipo de pieza:</label>
                    <input
                      id="piece-code"
                      className="form-control"
                      style={{ maxWidth: 180 }}
                      value={pieceCode}
                      maxLength={12}
                      placeholder="AM-B"
                      onChange={(e) => setPieceCode(e.target.value.toUpperCase())}
                      required
                    />
                    <div className="form-text">
                      Solo lo que distingue a la pieza, por ejemplo AM-B. El año y el número se ponen solos.
                    </div>
                    <CodePreview prefix={pieceCode} code={createPieceCode} />
                  </div>
                  <div className="mb-3">
                    {pideFicha(createdSub) ? (
                      <IdentidadHerramienta
                        nameId="piece-name"
                        name={pieceName}
                        marca={pieceMarca}
                        codigo={pieceCodigo}
                        extras={pieceExtras}
                        identity_status={pieceIdentityStatus}
                        onChange={(patch) => {
                          if ("name" in patch) setPieceName(patch.name);
                          if ("marca" in patch) setPieceMarca(patch.marca);
                          if ("codigo" in patch) setPieceCodigo(patch.codigo);
                          if ("extras" in patch) setPieceExtras(patch.extras);
                          if ("identity_status" in patch) setPieceIdentityStatus(patch.identity_status);
                        }}
                      />
                    ) : (
                      <>
                        <label className="form-label fw-bold" htmlFor="piece-name">Nombre de la pieza:</label>
                        <input
                          id="piece-name"
                          className="form-control"
                          value={pieceName}
                          onChange={(e) => setPieceName(e.target.value)}
                          placeholder="Amoladora chica Makita verde"
                          required
                        />
                      </>
                    )}
                  </div>
                  {createdSub?.inner_quantity && (
                    <div className="mb-3">
                      <label className="form-label fw-bold" htmlFor="piece-inside">{categories.find((cat) => cat.name === (createdSub?.category || formData.category))?.unit === "metro" ? "Cuántos metros hay:" : "Cuántos hay adentro:"}</label>
                      <NumberInput
                        id="piece-inside"
                        min="1"
                        className="form-control"
                        value={pieceContent}
                        onChange={(e) => setPieceContent(e.target.value)}
                        required
                      />
                    </div>
                  )}
                  <div className="mb-3">
                    <label className="form-label fw-bold" htmlFor="piece-description">Descripción:</label>
                    <textarea
                      id="piece-description"
                      className="form-control"
                      rows="2"
                      value={pieceDescription}
                      onChange={(e) => setPieceDescription(e.target.value)}
                      placeholder="Qué es, para reconocerlo. No es una observación."
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label fw-bold" htmlFor="piece-note">Observación:</label>
                    <textarea
                      id="piece-note"
                      className="form-control"
                      rows="2"
                      value={pieceNote}
                      onChange={(e) => setPieceNote(e.target.value)}
                      placeholder="Una nota de esta pieza, si hace falta"
                    />
                  </div>
                  <div className="form-check mb-3">
                    <input
                      id="piece-broken"
                      type="checkbox"
                      className="form-check-input"
                      checked={pieceBroken}
                      onChange={(e) => setPieceBroken(e.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="piece-broken">Rota</label>
                  </div>
                  {pieceBroken && (
                    <>
                      <div className="mb-3">
                        <label className="form-label fw-bold" htmlFor="piece-damage">Qué le pasó:</label>
                        <textarea
                          id="piece-damage"
                          className="form-control"
                          rows="2"
                          value={pieceDamage}
                          onChange={(e) => setPieceDamage(e.target.value)}
                        />
                      </div>
                      <div className="mb-3">
                        <label className="form-label fw-bold" htmlFor="piece-repair">Qué habría que hacer:</label>
                        <textarea
                          id="piece-repair"
                          className="form-control"
                          rows="2"
                          value={pieceRepair}
                          onChange={(e) => setPieceRepair(e.target.value)}
                        />
                      </div>
                    </>
                  )}
                </>
              ) : mode === "create" ? (
                <>
                  <div className="mb-3">
                    <label className="form-label fw-bold">Subcategoría:</label>
                    <input
                      type="text"
                      className="form-control"
                      value={formData.name}
                      onChange={(e) =>
                        setFormData({ ...formData, name: e.target.value })
                      }
                      required
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-bold">Descripción:</label>
                    <textarea
                      className="form-control"
                      rows="3"
                      value={formData.description}
                      onChange={(e) =>
                        setFormData({ ...formData, description: e.target.value })
                      }
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-bold" htmlFor="subcategory-aliases">Otros nombres:</label>
                    <input
                      id="subcategory-aliases"
                      className="form-control"
                      value={formData.aliases}
                      placeholder="codo, curva 90"
                      onChange={(e) =>
                        setFormData({ ...formData, aliases: e.target.value })
                      }
                    />
                    <div className="form-text">
                      Separalos con coma. La búsqueda los toma aunque no estén en el nombre.
                    </div>
                  </div>

                  {formData.quantityOnly && (
                  <>
                  <div className="mb-3">
                    <label className="form-label fw-bold">Cantidad:</label>
                    <NumberInput
                      className="form-control"
                      min="1"
                      value={formData.quantity}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          quantity: e.target.value,
                        })
                      }
                      required
                    />
                  </div>
                  <div className="mb-3">
                    <label className="form-label fw-bold">Tipo de carga:</label>
                    <select
                      className="form-select"
                      value={createEntry.stock_entry}
                      onChange={(e) => setCreateEntry({ ...createEntry, stock_entry: e.target.value })}
                    >
                      <option value="ingreso">Ingreso (trajeron mercadería)</option>
                      <option value="ajuste">Ajuste (corrección, poco registro)</option>
                    </select>
                  </div>
                  {createEntry.stock_entry === "ingreso" && (
                    <>
                      <div className="mb-3">
                        <label className="form-label">Día del ingreso</label>
                        <input
                          type="date"
                          className="form-control"
                          value={createEntry.occurredAt || todayKey()}
                          max={todayKey()}
                          disabled={isLoading}
                          onChange={(e) =>
                            setCreateEntry({ ...createEntry, occurredAt: e.target.value || todayKey() })
                          }
                        />
                        <div className="form-text">Por defecto es hoy. Si entraron ayer, cambiá el día.</div>
                      </div>
                      <div className="mb-3">
                        <label className="form-label">Quién lo trajo (opcional)</label>
                        <PersonPicker
                          value={createEntry.entry_person}
                          onChange={(entry_person) => setCreateEntry({ ...createEntry, entry_person })}
                          disabled={isLoading}
                        />
                      </div>
                      <div className="mb-3">
                        <label className="form-label">Nota (opcional)</label>
                        <input
                          className="form-control"
                          value={createEntry.entry_note}
                          onChange={(e) => setCreateEntry({ ...createEntry, entry_note: e.target.value })}
                          placeholder="Ej. pedido de 100 pares"
                        />
                      </div>
                    </>
                  )}
                  </>
                  )}

                  <div className="mb-3">
                    <label className="form-label fw-bold">Categoría:</label>
                    <CategoryPicker
                      categories={categories}
                      value={formData.category}
                      onChange={(name) => setFormData({ ...formData, category: name })}
                    />
                    {categories.find((cat) => cat.name === formData.category)?.hint && (
                      <div className="form-text mt-2">
                        {categories.find((cat) => cat.name === formData.category).hint}
                      </div>
                    )}
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-bold">Depósito:</label>
                    <select
                      className="form-select"
                      value={formData.shed_id}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          shed_id: e.target.value,
                          zone_id: "",
                        })
                      }
                      required
                    >
                      {sheds.map((shed) => (
                        <option key={shed.id} value={shed.id}>
                          {shed.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-bold">Zona:</label>
                    <select
                      className="form-select"
                      value={formData.zone_id}
                      onChange={(e) =>
                        setFormData({ ...formData, zone_id: e.target.value })
                      }
                      required
                      disabled={!formData.shed_id || zones.length === 0}
                    >
                      <option value="">Seleccionar zona</option>
                      {zones.map((zone) => (
                        <option key={zone.id} value={zone.id}>
                          {zone.name}
                        </option>
                      ))}
                    </select>
                    {formData.shed_id && zones.length === 0 && (
                      <div className="form-text text-danger">
                        Este depósito no tiene zonas. Créelas desde Gestión depósitos.
                      </div>
                    )}
                  </div>

                  <div className="form-check mb-3">
                    <input
                      id="quantity-only"
                      type="checkbox"
                      className="form-check-input"
                      checked={formData.quantityOnly}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          quantityOnly: e.target.checked,
                          innerQuantity: e.target.checked ? false : formData.innerQuantity,
                        })
                      }
                    />
                    <label className="form-check-label" htmlFor="quantity-only">
                      Solo cantidad (sin código por pieza)
                    </label>
                  </div>

                  <div className="form-check mb-3">
                    <input
                      id="inner-quantity"
                      type="checkbox"
                      className="form-check-input"
                      checked={Boolean(formData.innerQuantity) && !formData.quantityOnly}
                      disabled={formData.quantityOnly}
                      onChange={(e) =>
                        setFormData({ ...formData, innerQuantity: e.target.checked })
                      }
                    />
                    <label className="form-check-label" htmlFor="inner-quantity">
                      Cantidad dentro del código
                    </label>
                    <div className="form-text">
                      Un código guarda cuántos hay adentro, por ejemplo una caja de 100 o un juego de 4.
                    </div>
                  </div>

                  {!formData.quantityOnly && (
                    <div className="mb-3">
                      <label className="form-label fw-bold" htmlFor="subcategory-prefix">
                        Prefijo
                      </label>
                      <input
                        id="subcategory-prefix"
                        className="form-control"
                        style={{ maxWidth: 180 }}
                        value={prefix}
                        maxLength={12}
                        onChange={(e) => {
                          setPrefixTouched(true);
                          setPrefix(e.target.value.toUpperCase());
                        }}
                        required
                      />
                      <div className="form-text">
                        {prefix
                          ? `La primera pieza va a ser ${prefix}-${String(new Date().getFullYear()).slice(-2)}-001.`
                          : "Letras y guiones, por ejemplo AM-C."}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {isLockedToItem ? (
                    <div className="mb-3">
                      <div className="form-text px-0">
                        {lockedItem
                          ? `${lockedItem.actualAmount} disp.${
                              lockedItem.zone_name
                                ? ` — ${lockedItem.zone_name}`
                                : ""
                            }`
                          : "Cargando…"}
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="mb-3">
                        <label className="form-label fw-bold">
                          Buscar producto a actualizar:
                        </label>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Buscar por nombre..."
                          value={searchTerm}
                          onChange={(e) =>
                            setSearchTerm(e.target.value.toLowerCase())
                          }
                        />
                      </div>

                      <div className="mb-3">
                        <label className="form-label fw-bold">Producto:</label>
                        <select
                          className="form-select"
                          value={updateData.item_id || ""}
                          onChange={(e) =>
                            setUpdateData({
                              ...updateData,
                              item_id: parseInt(e.target.value, 10),
                            })
                          }
                          required
                        >
                          <option value="">Seleccionar producto</option>
                          {items
                            .filter((item) =>
                              item.name.toLowerCase().includes(searchTerm)
                            )
                            .map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.name} ({item.actualAmount} disp. -{" "}
                                {item?.shedName || "Sin galpón"} /{" "}
                                {item.zone_name || "Sin zona"})
                              </option>
                            ))}
                        </select>
                      </div>
                    </>
                  )}

                  {selectedUpdateItem && (
                    <div className="mb-3 border rounded p-3">
                      <div className="form-label fw-bold mb-2">Subcategoría</div>
                      <div className="mb-2">
                        <label className="form-label" htmlFor="update-item-name">Nombre</label>
                        <input
                          id="update-item-name"
                          className="form-control"
                          value={profileName}
                          onChange={(e) => setProfileName(e.target.value)}
                        />
                      </div>
                      <div className="mb-2">
                        <label className="form-label" htmlFor="update-item-description">Descripción</label>
                        <textarea
                          id="update-item-description"
                          className="form-control"
                          rows="3"
                          value={profileDescription}
                          onChange={(e) => setProfileDescription(e.target.value)}
                        />
                      </div>
                      <div className="mb-2">
                        <label className="form-label" htmlFor="update-aliases">Otros nombres</label>
                        <input
                          id="update-aliases"
                          className="form-control"
                          value={aliasesText}
                          placeholder="codo, curva 90"
                          onChange={(e) => setAliasesText(e.target.value)}
                        />
                        <div className="form-text">
                          Separalos con coma. Sirven para encontrar este producto con otro nombre.
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-outline-primary btn-sm"
                        disabled={isLoading || !profileDirty || !profileName.trim()}
                        onClick={saveProfile}
                      >
                        Guardar subcategoría
                      </button>
                    </div>
                  )}

                  {isAdmin && selectedUpdateItem && (
                    <div className="mb-3 border rounded p-3">
                      <div className="form-label fw-bold">Cómo se cuenta</div>
                      {[
                        ["quantity", "Solo cantidad"],
                        ["units", "Un código por pieza"],
                        ["inner", "Cantidad dentro del código"],
                      ].map(([value, label]) => (
                        <div className="form-check" key={value}>
                          <input
                            id={`counting-${value}`}
                            type="radio"
                            className="form-check-input"
                            name="counting-mode"
                            checked={countingMode === value}
                            onChange={() => pickCounting(value)}
                          />
                          <label className="form-check-label" htmlFor={`counting-${value}`}>{label}</label>
                        </div>
                      ))}
                      {currentCounting === "quantity" && countingMode !== "quantity" && (
                        <div className="mt-2">
                          <label className="form-label" htmlFor="counting-prefix">Prefijo</label>
                          <input
                            id="counting-prefix"
                            className="form-control"
                            style={{ maxWidth: 180 }}
                            maxLength={12}
                            value={countingPrefix}
                            onChange={(e) => setCountingPrefix(e.target.value.toUpperCase())}
                          />
                        </div>
                      )}
                      <div className="form-text mt-2">{countingHelp}</div>
                      {countingNotice && (
                        <div className="alert alert-success py-2 mt-2 mb-0">{countingNotice}</div>
                      )}
                      <button
                        type="button"
                        className="btn btn-outline-primary btn-sm mt-2"
                        disabled={isLoading || countingMode === currentCounting}
                        onClick={saveCounting}
                      >
                        Guardar forma de contar
                      </button>
                    </div>
                  )}

                  {!selectedUpdateItem ? null : updateInner ? (
                    <>
                      {existingPieces.length > 0 && (
                        <div className="mb-3">
                          <label className="form-label fw-bold">Códigos que ya existen</label>
                          {existingPieces.map((piece) => (
                            <div className="row g-2 align-items-center mb-2" key={piece.id}>
                              <div className="col-4">
                                <div className="fw-semibold">{piece.code}</div>
                                <div className="small text-muted">{piece.status_label}</div>
                              </div>
                              <div className="col-5">
                                <input
                                  className="form-control"
                                  placeholder="Nombre"
                                  value={piece.name}
                                  onChange={(e) =>
                                    setExistingPieces((prev) =>
                                      prev.map((row) =>
                                        row.id === piece.id ? { ...row, name: e.target.value } : row
                                      )
                                    )
                                  }
                                />
                              </div>
                              <div className="col-3">
                                <NumberInput
                                  min="0"
                                  className="form-control"
                                  aria-label={`Cantidad de ${piece.code}`}
                                  value={piece.quantity}
                                  disabled={!isAdmin}
                                  onChange={(e) =>
                                    setExistingPieces((prev) =>
                                      prev.map((row) =>
                                        row.id === piece.id ? { ...row, quantity: e.target.value } : row
                                      )
                                    )
                                  }
                                />
                              </div>
                            </div>
                          ))}
                          <div className="form-text mb-2">
                            Escribí la cantidad que queda en depósito. Puede ser cualquier número, no hace falta ir de a 1.
                            {selectedUpdateItem?.unit === "metro" ? " 1 es un metro." : ""}
                            {" "}Si el código está Usado, ponerle cantidad lo reactiva (vuelve al depósito con ese mismo código).
                          </div>
                          <div className="d-flex gap-2">
                            <button
                              type="button"
                              className="btn btn-outline-primary btn-sm"
                              onClick={saveNames}
                              disabled={isLoading}
                            >
                              Guardar nombres
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                className="btn btn-outline-primary btn-sm"
                                onClick={saveContents}
                                disabled={isLoading}
                              >
                                Guardar cantidades
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      <div className="mb-3">
                        <div className="d-flex justify-content-between align-items-center mb-2">
                          <label className="form-label fw-bold mb-0">Códigos nuevos</label>
                          <button
                            type="button"
                            className="btn btn-outline-primary btn-sm"
                            onClick={() =>
                              setNewPieces((prev) => [
                                ...prev,
                                {
                                  prefix: selectedUpdateItem?.code_prefix || "",
                                  name: "",
                                  quantity: "",
                                },
                              ])
                            }
                          >
                            Agregar código
                          </button>
                        </div>
                        {newPieces.length === 0 ? (
                          <div className="form-text">Tocá Agregar código para sumar uno o varios de una sola vez.</div>
                        ) : (
                          newPieces.map((piece, index) => (
                            <div className="border rounded p-2 mb-2" key={index}>
                              <div className="row g-2 mb-2">
                                <div className="col-4">
                                  <input
                                    className="form-control"
                                    aria-label="Tipo"
                                    placeholder="Tipo"
                                    maxLength={12}
                                    value={piece.prefix || ""}
                                    onChange={(e) =>
                                      setNewPieces((prev) =>
                                        prev.map((row, rowIndex) =>
                                          rowIndex === index
                                            ? { ...row, prefix: e.target.value.toUpperCase() }
                                            : row
                                        )
                                      )
                                    }
                                  />
                                  <CodePreview prefix={piece.prefix} code={newPieceCodes[index]} />
                                </div>
                                <div className="col-8">
                                  <input
                                    className="form-control"
                                    placeholder="Nombre"
                                    value={piece.name || ""}
                                    onChange={(e) =>
                                      setNewPieces((prev) =>
                                        prev.map((row, rowIndex) =>
                                          rowIndex === index ? { ...row, name: e.target.value } : row
                                        )
                                      )
                                    }
                                  />
                                </div>
                              </div>
                              <div className="d-flex gap-2 align-items-end">
                                <div className="flex-grow-1">
                                  <label className="form-label mb-1">
                                    {selectedUpdateItem?.unit === "metro" ? "Cuántos metros hay" : "Cuántos hay adentro"}
                                  </label>
                                  <NumberInput
                                    min="1"
                                    className="form-control"
                                    value={piece.quantity || ""}
                                    onChange={(e) =>
                                      setNewPieces((prev) =>
                                        prev.map((row, rowIndex) =>
                                          rowIndex === index ? { ...row, quantity: e.target.value } : row
                                        )
                                      )
                                    }
                                  />
                                </div>
                                <button
                                  type="button"
                                  className="btn btn-outline-secondary btn-sm"
                                  onClick={() =>
                                    setNewPieces((prev) => prev.filter((_, rowIndex) => rowIndex !== index))
                                  }
                                >
                                  Quitar
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                        <div className="form-text">
                          Podés cargar varios códigos juntos y guardar una sola vez.
                        </div>
                      </div>
                      <div className="mb-3">
                        <label className="form-label fw-bold">Tipo de carga:</label>
                        <select
                          className="form-select"
                          value={updateData.stock_entry || "ingreso"}
                          onChange={(e) =>
                            setUpdateData({ ...updateData, stock_entry: e.target.value })
                          }
                        >
                          <option value="ingreso">Ingreso (trajeron mercadería)</option>
                          <option value="ajuste">Ajuste (corrección, poco registro)</option>
                        </select>
                        <div className="form-text">
                          Si subís la cantidad de un código o agregás uno nuevo, el ingreso aparece en el Historial.
                        </div>
                      </div>
                      {(updateData.stock_entry || "ingreso") === "ingreso" && (
                        <>
                          <div className="mb-3">
                            <label className="form-label">Día del ingreso</label>
                            <input
                              type="date"
                              className="form-control"
                              value={updateData.occurredAt || todayKey()}
                              max={todayKey()}
                              disabled={isLoading}
                              onChange={(e) =>
                                setUpdateData({ ...updateData, occurredAt: e.target.value || todayKey() })
                              }
                            />
                            <div className="form-text">Por defecto es hoy. Si entraron ayer, cambiá el día.</div>
                          </div>
                          <div className="mb-3">
                            <label className="form-label">Quién lo trajo (opcional)</label>
                            <PersonPicker
                              value={updateData.entry_person || ""}
                              onChange={(entry_person) => setUpdateData({ ...updateData, entry_person })}
                              disabled={isLoading}
                            />
                          </div>
                          <div className="mb-3">
                            <label className="form-label">Nota (opcional)</label>
                            <input
                              className="form-control"
                              value={updateData.entry_note || ""}
                              onChange={(e) =>
                                setUpdateData({ ...updateData, entry_note: e.target.value })
                              }
                              placeholder="Ej. pedí 100 y llegaron hoy"
                            />
                          </div>
                        </>
                      )}
                    </>
                  ) : (
                  <>
                  <div className="mb-3">
                    <label className="form-label fw-bold">Cantidad:</label>
                    <NumberInput
                      className="form-control"
                      min="1"
                      value={updateData.quantity}
                      onChange={(e) =>
                        setUpdateData({
                          ...updateData,
                          quantity: e.target.value,
                        })
                      }
                      required
                    />
                  </div>

                  <div className="mb-3">
                    <label className="form-label fw-bold">Acción:</label>
                    <select
                      className="form-select"
                      value={updateData.action}
                      onChange={(e) =>
                        setUpdateData({
                          ...updateData,
                          action: e.target.value,
                          codesText: "",
                        })
                      }
                    >
                      <option value="add">Agregar stock</option>
                      <option value="rest">Quitar stock</option>
                    </select>
                  </div>

                  {updateData.action === "add" && (
                    <>
                      <div className="mb-3">
                        <label className="form-label fw-bold">Tipo de carga:</label>
                        <select
                          className="form-select"
                          value={updateData.stock_entry || "ingreso"}
                          onChange={(e) =>
                            setUpdateData({ ...updateData, stock_entry: e.target.value })
                          }
                        >
                          <option value="ingreso">Ingreso (trajeron mercadería)</option>
                          <option value="ajuste">Ajuste (corrección, poco registro)</option>
                        </select>
                        <div className="form-text">
                          El ingreso aparece en el Historial. El ajuste queda oculto salvo que lo incluyas.
                        </div>
                      </div>
                      {(updateData.stock_entry || "ingreso") === "ingreso" && (
                        <>
                          <div className="mb-3">
                            <label className="form-label">Día del ingreso</label>
                            <input
                              type="date"
                              className="form-control"
                              value={updateData.occurredAt || todayKey()}
                              max={todayKey()}
                              disabled={isLoading}
                              onChange={(e) =>
                                setUpdateData({ ...updateData, occurredAt: e.target.value || todayKey() })
                              }
                            />
                            <div className="form-text">Por defecto es hoy. Si entraron ayer, cambiá el día.</div>
                          </div>
                          <div className="mb-3">
                            <label className="form-label">Quién lo trajo (opcional)</label>
                            <PersonPicker
                              value={updateData.entry_person || ""}
                              onChange={(entry_person) => setUpdateData({ ...updateData, entry_person })}
                              disabled={isLoading}
                            />
                          </div>
                          <div className="mb-3">
                            <label className="form-label">Nota (opcional)</label>
                            <input
                              className="form-control"
                              value={updateData.entry_note || ""}
                              onChange={(e) =>
                                setUpdateData({ ...updateData, entry_note: e.target.value })
                              }
                              placeholder="Ej. pedí 100 y llegaron hoy"
                            />
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {askStockZone && (
                    <div className="mb-3">
                      <label className="form-label fw-bold">Zona:</label>
                      <select
                        className="form-select"
                        value={updateData.zone_id || ""}
                        onChange={(e) =>
                          setUpdateData({ ...updateData, zone_id: e.target.value })
                        }
                        required
                      >
                        <option value="">Elegí una zona</option>
                        {stockZones.map((row) => (
                          <option key={row.zone_id} value={row.zone_id}>
                            {row.zone_name} ({row.quantity})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {updateTracksUnits && updateData.action === "add" && (
                    <div className="mb-3">
                      <label className="form-label fw-bold">Piezas nuevas</label>
                      {newPieces.map((piece, index) => (
                        <div className="border rounded p-2 mb-2" key={index}>
                          <div className="row g-2 mb-2">
                            <div className="col-4">
                              <label className="form-label mb-1">Tipo</label>
                              <input
                                className="form-control"
                                value={piece.prefix}
                                aria-label="Tipo"
                                placeholder="Tipo"
                                maxLength={12}
                                onChange={(e) =>
                                  setNewPieces((prev) =>
                                    prev.map((row, rowIndex) =>
                                      rowIndex === index ? { ...row, prefix: e.target.value.toUpperCase() } : row
                                    )
                                  )
                                }
                              />
                              <CodePreview prefix={piece.prefix} code={newPieceCodes[index]} />
                            </div>
                            {!fichaActual && (
                              <div className="col-8">
                                <label className="form-label mb-1">Nombre de la pieza</label>
                                <input
                                  className="form-control"
                                  placeholder="Nombre de la pieza"
                                  value={piece.name}
                                  required
                                  onChange={(e) =>
                                    setNewPieces((prev) =>
                                      prev.map((row, rowIndex) =>
                                        rowIndex === index ? { ...row, name: e.target.value } : row
                                      )
                                    )
                                  }
                                />
                              </div>
                            )}
                          </div>
                          {fichaActual && (
                            <IdentidadHerramienta
                              name={piece.name}
                              marca={piece.marca}
                              codigo={piece.codigo}
                              extras={piece.extras}
                              identity_status={piece.identity_status || "identificada"}
                              onChange={(patch) =>
                                setNewPieces((prev) =>
                                  prev.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row))
                                )
                              }
                            />
                          )}
                        </div>
                      ))}
                      <div className="form-text">
                        En tipo poné solo lo que distingue a la pieza, por ejemplo AM-B. El año y el número se ponen solos.
                        El nombre es obligatorio. Marca y código del fabricante son opcionales.
                      </div>
                    </div>
                  )}

                  {updateTracksUnits && updateData.action === "rest" && (
                    <div className="mb-3">
                      <label className="form-label fw-bold">Códigos (opcional)</label>
                      <textarea
                        className="form-control"
                        rows="3"
                        value={updateData.codesText}
                        onChange={(e) =>
                          setUpdateData({ ...updateData, codesText: e.target.value })
                        }
                      />
                      <div className="form-text">
                        Si lo dejás vacío, se dan de baja las piezas más antiguas que están en depósito.
                      </div>
                    </div>
                  )}

                  {updateTracksUnits && existingPieces.length > 0 && (
                    <div className="mb-3">
                      <label className="form-label fw-bold">Piezas que ya existen</label>
                      {existingPieces.map((piece) => (
                        <div className="row g-2 align-items-center mb-2" key={piece.id}>
                          <div className="col-5">
                            <div className="fw-semibold">{piece.code}</div>
                            <div className="small text-muted">{piece.status_label}</div>
                          </div>
                          <div className="col-7">
                            {fichaActual ? (
                              <IdentidadHerramienta
                                name={piece.name}
                                marca={piece.marca}
                                codigo={piece.codigo}
                                extras={piece.extras}
                                identity_status={piece.identity_status || "identificada"}
                                onChange={(patch) =>
                                  setExistingPieces((prev) =>
                                    prev.map((row) => (row.id === piece.id ? { ...row, ...patch } : row))
                                  )
                                }
                              />
                            ) : (
                              <input
                                className="form-control"
                                placeholder="Nombre de la pieza"
                                value={piece.name}
                                onChange={(e) =>
                                  setExistingPieces((prev) =>
                                    prev.map((row) =>
                                      row.id === piece.id ? { ...row, name: e.target.value } : row
                                    )
                                  )
                                }
                              />
                            )}
                          </div>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="btn btn-outline-primary btn-sm"
                        onClick={saveNames}
                        disabled={isLoading}
                      >
                        {fichaActual ? "Guardar datos" : "Guardar nombres"}
                      </button>
                    </div>
                  )}
                  </>
                  )}
                </>
              )}

              {mode === "update" && selectedUpdateItem && (
                showRetire ? (
                <div className="border rounded p-3 mb-3">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <div className="form-label fw-bold mb-0">Retirar</div>
                    <button
                      type="button"
                      className="btn btn-link btn-sm"
                      onClick={() => setShowRetire(false)}
                    >
                      Cerrar
                    </button>
                  </div>
                  {(updateTracksUnits || updateInner) && (
                    <div className="mb-2">
                      <label className="form-label">Código</label>
                      <select
                        className="form-select"
                        value={retireCode}
                        onChange={(e) => setRetireCode(e.target.value)}
                      >
                        <option value="">Elegí un código</option>
                        {existingPieces
                          .filter((piece) => piece.status !== "consumida" && (updateInner ? Number(piece.quantity) > 0 : piece.status === "en_stock"))
                          .map((piece) => (
                            <option key={piece.id} value={piece.code}>
                              {piece.code}{piece.name ? ` · ${piece.name}` : ""}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                  {(!updateTracksUnits || updateInner) && (
                    <div className="mb-2">
                      <label className="form-label">{selectedUpdateItem.unit === "metro" ? "Metros" : "Cantidad"}</label>
                      <NumberInput
                        min="1"
                        className="form-control"
                        value={retireAmount}
                        onChange={(e) => setRetireAmount(e.target.value)}
                      />
                    </div>
                  )}
                  {selectedUpdateItem.is_consumable && (
                    <div className="mb-2">
                      <div className="form-check">
                        <input
                          id="stock-retire-obra"
                          type="radio"
                          className="form-check-input"
                          name="stock-retire-where"
                          checked={!retireInShed}
                          onChange={() => setRetireInShed(false)}
                        />
                        <label className="form-check-label" htmlFor="stock-retire-obra">A una obra</label>
                      </div>
                      <div className="form-check">
                        <input
                          id="stock-retire-shed"
                          type="radio"
                          className="form-check-input"
                          name="stock-retire-where"
                          checked={retireInShed}
                          onChange={() => setRetireInShed(true)}
                        />
                        <label className="form-check-label" htmlFor="stock-retire-shed">Se usó en el galpón</label>
                      </div>
                    </div>
                  )}
                  {!retireUsedInShed && (
                    <div className="mb-2">
                      <label className="form-label">Obra</label>
                      <ObraPicker obras={obras} value={retirePlace} onChange={setRetirePlace} />
                    </div>
                  )}
                  <div className="mb-2">
                    <label className="form-label">{retireUsedInShed ? "Quién lo usó" : "Quién lo retira"}</label>
                    <PersonPicker value={retirePerson} onChange={setRetirePerson} disabled={isLoading} />
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline-danger btn-sm"
                    disabled={isLoading}
                    onClick={handleStockRetire}
                  >
                    {retireUsedInShed ? "Marcar usado" : "Retirar"}
                  </button>
                </div>
                ) : (
                <div className="mb-3">
                  <button
                    type="button"
                    className="btn btn-outline-danger btn-sm"
                    onClick={() => setShowRetire(true)}
                  >
                    Retirar
                  </button>
                </div>
                )
              )}

              <div className="d-flex justify-content-end mt-3 gap-2 position-sticky bottom-0 bg-white py-2">
                <button
                  type="button"
                  className="btn btn-outline-secondary"
                  onClick={onClose}
                  disabled={isLoading}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={isLoading}
                >
                  {isLoading
                    ? "Procesando..."
                    : mode === "create" && createStep === "piece"
                      ? "Agregar"
                      : mode === "create"
                        ? formData.quantityOnly
                          ? "Crear"
                          : "Crear subcategoría"
                        : updateInner
                          ? (newPieces.some((piece) => (piece.name || "").trim() || String(piece.quantity ?? "").trim() || (piece.prefix || "").trim())
                            ? (newPieces.filter((piece) => (piece.name || "").trim() || String(piece.quantity ?? "").trim()).length > 1
                              ? "Agregar códigos"
                              : "Agregar código")
                            : "Guardar cantidades")
                          : "Actualizar stock"}
                </button>
              </div>
            </form>
            )}
            </>
            )}
          </div>
        </div>
      </div>
    </div>
    <FeedbackModal
      open={Boolean(feedback)}
      type={feedback?.type}
      message={feedback?.message}
      onClose={() => setFeedback(null)}
      zIndex={1100}
    />
    </>
  );
};

export default UpdateItemModal;
