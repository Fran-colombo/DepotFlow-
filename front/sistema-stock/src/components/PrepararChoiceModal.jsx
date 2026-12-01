import { useEffect, useState } from "react";
import {
  draftDisplayName,
  draftPiecesCount,
  loadPreparadosDrafts,
  newDraft,
  savePreparadosDrafts,
} from "../utils/preparadosDrafts";

const PrepararChoiceModal = ({ open, item, onClose, onChosen }) => {
  const [drafts, setDrafts] = useState([]);
  const [newName, setNewName] = useState("");
  const [mode, setMode] = useState("new"); // new | existing
  const [selectedId, setSelectedId] = useState(null);

  useEffect(() => {
    if (!open) return;
    const stored = loadPreparadosDrafts();
    const withLines = (stored.drafts || []).filter((d) => (d.lines || []).length > 0 || d.name || d.place);
    const all = stored.drafts || [];
    setDrafts(all);
    setSelectedId(stored.activeDraftId || all[0]?.id || null);
    setMode(withLines.length ? "existing" : "new");
    setNewName("");
  }, [open, item?.id]);

  if (!open || !item) return null;

  const confirm = () => {
    let draftId = selectedId;
    let draftsNext = [...drafts];

    if (mode === "new") {
      const draft = newDraft(newName.trim());
      draftsNext = [...draftsNext, draft];
      draftId = draft.id;
      savePreparadosDrafts(draftsNext, draftId);
    } else {
      if (!draftId) return;
      savePreparadosDrafts(draftsNext, draftId);
    }

    onChosen?.({
      item,
      draftId,
      cartName: mode === "new" ? newName.trim() : undefined,
    });
  };

  const existing = drafts.filter((d) => d.id);

  return (
    <div
      className="modal show d-block fade"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1075 }}
      onClick={onClose}
    >
      <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title mb-0">Preparar para retirar</h5>
            <button type="button" className="btn-close" aria-label="Cerrar" onClick={onClose} />
          </div>
          <div className="modal-body">
            <p className="mb-2">
              Vas a armar lo de <strong>{item.name}</strong> para que lo busquen después.
              Al preparar, el stock queda <strong>reservado</strong> hasta confirmar el retiro o deshacer.
            </p>
            <p className="small text-secondary mb-3">
              Podés crear un carrito nuevo o sumar este producto a uno que ya estés armando.
            </p>

            <div className="vstack gap-2 mb-3">
              <label className="border rounded p-2 mb-0 d-flex gap-2 align-items-start">
                <input
                  type="radio"
                  className="mt-1"
                  checked={mode === "new"}
                  onChange={() => setMode("new")}
                />
                <span className="flex-grow-1">
                  <span className="fw-semibold d-block">Armar carrito nuevo</span>
                  <input
                    className="form-control form-control-sm mt-2"
                    placeholder="Nombre (ej. p/ Thedy)"
                    value={newName}
                    disabled={mode !== "new"}
                    onChange={(e) => setNewName(e.target.value)}
                    onFocus={() => setMode("new")}
                  />
                </span>
              </label>

              <label className="border rounded p-2 mb-0 d-flex gap-2 align-items-start">
                <input
                  type="radio"
                  className="mt-1"
                  checked={mode === "existing"}
                  disabled={!existing.length}
                  onChange={() => setMode("existing")}
                />
                <span className="flex-grow-1">
                  <span className="fw-semibold d-block">Sumar a un carrito existente</span>
                  {!existing.length ? (
                    <span className="small text-secondary">Todavía no hay carritos a medio armar.</span>
                  ) : (
                    <div className="vstack gap-1 mt-2">
                      {existing.map((draft, index) => (
                        <label key={draft.id} className="d-flex align-items-center gap-2 small mb-0">
                          <input
                            type="radio"
                            name="prep-draft"
                            checked={mode === "existing" && selectedId === draft.id}
                            disabled={mode !== "existing"}
                            onChange={() => {
                              setMode("existing");
                              setSelectedId(draft.id);
                            }}
                          />
                          <span>
                            {draftDisplayName(draft, index)}
                            {(draft.place || "").trim() ? ` · ${draft.place}` : ""}
                            {` · ${draftPiecesCount(draft)} u.`}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </span>
              </label>
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-secondary" onClick={onClose}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={mode === "existing" && !selectedId}
              onClick={confirm}
            >
              Continuar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PrepararChoiceModal;
