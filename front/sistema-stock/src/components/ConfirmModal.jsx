import { useCallback, useRef, useState } from "react";

const ConfirmModal = ({
  open,
  title = "Confirmar",
  message,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  tone = "primary",
  busy = false,
  onConfirm,
  onCancel,
  zIndex = 2100,
}) => {
  if (!open) return null;

  const headerClass =
    tone === "danger"
      ? "bg-danger text-white"
      : tone === "success"
        ? "bg-success text-white"
        : "bg-primary text-white";
  const confirmClass =
    tone === "danger" ? "btn-danger" : tone === "success" ? "btn-success" : "btn-primary";

  return (
    <div
      className="modal show d-block fade"
      tabIndex="-1"
      style={{ backgroundColor: "rgba(0,0,0,0.55)", zIndex }}
      onClick={() => !busy && onCancel?.()}
    >
      <div className="modal-dialog modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className={`modal-header ${headerClass}`}>
            <h5 className="modal-title mb-0">{title}</h5>
            <button
              type="button"
              className="btn-close btn-close-white"
              disabled={busy}
              aria-label="Cerrar"
              onClick={onCancel}
            />
          </div>
          <div className="modal-body">
            {typeof message === "string" ? (
              <p className="mb-0" style={{ whiteSpace: "pre-wrap" }}>{message}</p>
            ) : (
              message
            )}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={onCancel}>
              {cancelLabel}
            </button>
            <button type="button" className={`btn ${confirmClass}`} disabled={busy} onClick={onConfirm}>
              {busy ? "Esperá…" : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export function useConfirm() {
  const [state, setState] = useState(null);
  const busyRef = useRef(false);

  const ask = useCallback((opts = {}) => {
    return new Promise((resolve) => {
      setState({
        title: opts.title || "Confirmar",
        message: opts.message || "¿Continuar?",
        confirmLabel: opts.confirmLabel || "Confirmar",
        cancelLabel: opts.cancelLabel || "Cancelar",
        tone: opts.tone || "primary",
        resolve,
      });
    });
  }, []);

  const close = useCallback((value) => {
    setState((current) => {
      if (current?.resolve) current.resolve(value);
      return null;
    });
    busyRef.current = false;
  }, []);

  const dialog = (
    <ConfirmModal
      open={Boolean(state)}
      title={state?.title}
      message={state?.message}
      confirmLabel={state?.confirmLabel}
      cancelLabel={state?.cancelLabel}
      tone={state?.tone}
      busy={busyRef.current}
      onConfirm={() => close(true)}
      onCancel={() => close(false)}
    />
  );

  return { ask, dialog };
}

export default ConfirmModal;
