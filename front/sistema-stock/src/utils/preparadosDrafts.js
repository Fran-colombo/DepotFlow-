const STORAGE_KEY = "preparados_drafts_v1";

export const newDraft = (name = "") => ({
  id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name: name || "",
  place: "",
  pickup_person: "",
  note: "",
  tripId: null,
  lines: [],
});

export const tripTitle = (trip) => {
  const name = (trip?.name || "").trim();
  const place = (trip?.place || "").trim();
  if (name && place) return `${name} - ${place}`;
  return name || place || "Carrito";
};

export const draftFromTrip = (trip) => {
  const place = (trip?.place || "").trim();
  const draft = newDraft((trip?.name || "").trim() || place);
  draft.tripId = trip?.id || null;
  draft.place = place;
  draft.pickup_person = trip?.pickup_person || "";
  draft.note = trip?.note || "";
  draft.lines = (trip?.lines || []).map((line) => ({
    itemId: line.itemId || line.item_id,
    quantity: Number(line.quantity || 1),
    code: line.code || "",
    unitId: line.unitId || line.unit_id || null,
    label: line.label || line.item_name || "",
  }));
  return draft;
};

export const loadPreparadosDrafts = () => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { drafts: [], activeDraftId: null };
    const parsed = JSON.parse(raw);
    const drafts = (Array.isArray(parsed?.drafts) ? parsed.drafts : []).map((draft) => ({
      ...draft,
      name: draft.name || "",
      tripId: draft.tripId || null,
      lines: Array.isArray(draft.lines) ? draft.lines : [],
    }));
    return {
      drafts,
      activeDraftId: parsed?.activeDraftId || drafts[0]?.id || null,
    };
  } catch {
    return { drafts: [], activeDraftId: null };
  }
};

export const savePreparadosDrafts = (drafts, activeDraftId) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ drafts, activeDraftId }));
  } catch {
    /* ignore */
  }
};

export const draftDisplayName = (draft, index = 0) => {
  const name = (draft?.name || "").trim();
  const place = (draft?.place || "").trim();
  return name || place || `Carrito ${index + 1}`;
};

export const draftPiecesCount = (draft) =>
  (draft?.lines || []).reduce((sum, line) => sum + Number(line.quantity || 1), 0);

export const lineDetailName = (line) => {
  const label = (line?.label || "").trim();
  if (line?.code && label && label !== line.code) return label;
  if (!line?.code && label) return label;
  return "";
};

export const summarizeSameItem = (lines) => {
  const list = lines || [];
  const total = list.reduce((sum, line) => sum + Number(line.quantity || 1), 0);
  const pieceName = list.map(lineDetailName).find((name) => name && list.some((line) => line.code && lineDetailName(line) === name));
  const anyName = pieceName || list.map(lineDetailName).find(Boolean) || "producto";
  const codes = list.filter((line) => line.code).map((line) => (
    lineDetailName(line) && lineDetailName(line) !== anyName
      ? `${lineDetailName(line)} (${line.code})`
      : line.code
  ));
  return { total, name: anyName, codes };
};

export const describeLine = (line) => {
  const qty = Number(line?.quantity || 1);
  const name = lineDetailName(line);
  if (line?.code) {
    return name ? `${name} (${line.code})` : line.code;
  }
  return `${qty} × ${name || "producto"}`;
};

export const describeDraftContents = (draft) => {
  const lines = draft?.lines || [];
  if (!lines.length) return "todavía vacío";
  const groups = new Map();
  lines.forEach((line) => {
    const key = line.itemId ?? line.label;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(line);
  });
  return [...groups.values()].map((group) => {
    const { total, name, codes } = summarizeSameItem(group);
    const extra = codes.length ? ` (${codes.join(", ")})` : "";
    return `${total} × ${name}${extra}`;
  }).join(", ");
};
