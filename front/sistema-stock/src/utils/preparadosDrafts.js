const STORAGE_KEY = "preparados_drafts_v1";

export const newDraft = (name = "") => ({
  id: `d-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name: name || "",
  place: "",
  pickup_person: "",
  note: "",
  lines: [],
});

export const loadPreparadosDrafts = () => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { drafts: [], activeDraftId: null };
    const parsed = JSON.parse(raw);
    const drafts = (Array.isArray(parsed?.drafts) ? parsed.drafts : []).map((draft) => ({
      ...draft,
      name: draft.name || "",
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
