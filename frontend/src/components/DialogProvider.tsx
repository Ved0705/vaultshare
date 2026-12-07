import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Style the confirm button as a destructive action. */
  danger?: boolean;
};

type PromptOptions = {
  title: string;
  label: string;
  initialValue?: string;
  confirmLabel?: string;
  maxLength?: number;
};

type DialogState =
  | ({ kind: "confirm"; resolve: (value: boolean) => void } & ConfirmOptions)
  | ({ kind: "prompt"; resolve: (value: string | null) => void } & PromptOptions);

type DialogApi = {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
};

const DialogContext = createContext<DialogApi | null>(null);

export function useDialog(): DialogApi {
  const context = useContext(DialogContext);
  if (!context) throw new Error("useDialog must be used inside <DialogProvider>.");
  return context;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<DialogState | null>(null);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => setDialog({ kind: "confirm", resolve, ...options })),
    [],
  );
  const prompt = useCallback(
    (options: PromptOptions) =>
      new Promise<string | null>((resolve) => setDialog({ kind: "prompt", resolve, ...options })),
    [],
  );

  return (
    <DialogContext.Provider value={{ confirm, prompt }}>
      {children}
      {dialog && <Dialog dialog={dialog} onDone={() => setDialog(null)} />}
    </DialogContext.Provider>
  );
}

function Dialog({ dialog, onDone }: { dialog: DialogState; onDone: () => void }) {
  const [value, setValue] = useState(dialog.kind === "prompt" ? (dialog.initialValue ?? "") : "");
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  function finish(accepted: boolean) {
    if (dialog.kind === "confirm") dialog.resolve(accepted);
    else dialog.resolve(accepted ? value : null);
    onDone();
  }

  useEffect(() => {
    if (dialog.kind === "prompt") inputRef.current?.select();
    else confirmRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") finish(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // finish only depends on the current dialog, which never changes while mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirmLabel = dialog.confirmLabel ?? (dialog.kind === "prompt" ? "Save" : "Confirm");
  const disabled = dialog.kind === "prompt" && !value.trim();

  return (
    <div
      className="modal-backdrop dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) finish(false);
      }}
    >
      <div
        className="modal-card small-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-dialog-title"
      >
        <div className="modal-header">
          <div>
            <h2 id="app-dialog-title">{dialog.title}</h2>
            {dialog.kind === "confirm" && <p className="dialog-message">{dialog.message}</p>}
          </div>
          <button className="icon-button" aria-label="Close" onClick={() => finish(false)}>
            <X size={19} />
          </button>
        </div>
        <form
          className="modal-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!disabled) finish(true);
          }}
        >
          {dialog.kind === "prompt" && (
            <label>
              {dialog.label}
              <input
                ref={inputRef}
                value={value}
                maxLength={dialog.maxLength}
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={() => finish(false)}>
              {dialog.kind === "confirm" ? (dialog.cancelLabel ?? "Cancel") : "Cancel"}
            </button>
            <button
              ref={confirmRef}
              type="submit"
              className={
                dialog.kind === "confirm" && dialog.danger
                  ? "primary-button danger-button"
                  : "primary-button"
              }
              disabled={disabled}
            >
              {confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
