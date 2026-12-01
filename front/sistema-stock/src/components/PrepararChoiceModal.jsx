import { useEffect, useState } from "react";
import {
  describeDraftContents,
  draftDisplayName,
  loadPreparadosDrafts,
  newDraft,
  savePreparadosDrafts,
} from "../utils/preparadosDrafts";

const PrepararChoiceModal = ({ open, item, onClose, onChosen }) => {
  const [drafts, setDrafts] = useState([]);
  const [newName, setNewName] = useState("");
  const [mode, setMode] = useState("new");
  const [selectedId, setSelectedId] = useState(null);

  useEffect(() => {
    if (!open) return;
    const stored = loadPreparadosDrafts();
    const all = stored.drafts || [];
    const usable = all.filter((d) => (d.lines || []).length > 0 || (d.name || "").trim() || (d.place || "").trim());
    setDrafts(usable);
    setSelectedId(usable.find((d) => d.id === stored.activeDraftId)?.id || usable[0]?.id || null);
    setMode(usable.length ? "existing" : "new");
    setNewName("");
  }, [open, item?.id]);

  if (!open || !item) return null;

  const confirm = () => {
    const stored = loadPreparadosDrafts();
    let draftId = selectedId;
    if (mode === "new") {
      const draft = newDraft(newName.trim());
      draftId = draft.id;
      savePreparadosDrafts([...stored.drafts, draft], draftId);
    } else {
      if (!draftId) return;
      savePreparadosDrafts(stored.drafts, draftId);
    }
    onChosen?.({
      item,
      draftId,
      cartName: mode === "new" ? newName.trim() : undefined,
    });
  };

  const canContinue = mode !== "existing" || Boolean(selectedId);

  return (
    <div
      className="modal show d-block fade"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1075 }}
      onClick={onClose}
    >
      <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
        <form
          className="modal-content"
          onSubmit={(e) => {
            e.preventDefault();
            if (canContinue) confirm();
          }}
        >
          <div className="modal-header">
            <h5 className="modal-title mb-0">Preparar para retirar</h5>
            <button type="button" className="btn-close" aria-label="Cerrar" onClick={onClose} />
          </div>
          <div className="modal-body">
            <p className="mb-3">
              Apartás lo que se van a llevar de <strong>{item.name}</strong>.
              Queda reservado hasta que lo retiren o lo deshagas.
            </p>
            <div className="fw-semibold mb-2">¿A qué carrito?</div>
            <div className="vstack gap-2">
              <label className="border rounded p-2 mb-0 d-flex gap-2 align-items-start">
                <input type="radio" className="mt-1" checked={mode === "new"} onChange={() => setMode("new")} />
                <span className="flex-grow-1">
                  <span className="fw-semibold d-block">Carrito nuevo</span>
                  <input
                    className="form-control form-control-sm mt-2"
                    placeholder="Nombre, ej. p/ Thedy"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onFocus={() => setMode("new")}
                  />
                </span>
              </label>
              {drafts.length === 0 ? (
                <div className="small text-secondary">No hay otro carrito armado.</div>
              ) : (
                drafts.map((draft, index) => {
                  const place = (draft.place || "").trim();
                  return (
                    <label key={draft.id} className="border rounded p-2 mb-0 d-flex gap-2 align-items-start">
                      <input
                        type="radio"
                        className="mt-1"
                        checked={mode === "existing" && selectedId === draft.id}
                        onChange={() => {
                          setMode("existing");
                          setSelectedId(draft.id);
                        }}
                      />
                      <span>
                        <span className="fw-semibold d-block">{draftDisplayName(draft, index)}</span>
                        <span className="small text-secondary d-block">
                          {place ? `Obra ${place}` : "Sin obra todavía"}
                          {" · ya lleva: "}
                          {describeDraftContents(draft)}
                        </span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-secondary" onClick={onClose}>
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn-success"
              disabled={!canContinue}
            >
              Continuar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default PrepararChoiceModal;
