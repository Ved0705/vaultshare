import { useState } from "react";
import { LoaderCircle, Plus, X } from "lucide-react";
import { api } from "../api";
import { readableError } from "../lib/format";

export default function CreateFolderModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.createFolder(name);
      await onCreated();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card small-modal">
        <div className="modal-header">
          <div>
            <div className="eyebrow">
              <span className="eyebrow-dot" /> ORGANIZE
            </div>
            <h2>New folder</h2>
            <p>Give your vaults a little structure.</p>
          </div>
          <button className="icon-button" onClick={onClose}>
            <X size={19} />
          </button>
        </div>
        <form className="modal-form" onSubmit={submit}>
          <label>
            Folder name
            <input
              autoFocus
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Work, Personal…"
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              Cancel
            </button>
            <button className="primary-button" disabled={busy || !name.trim()}>
              {busy ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <>
                  <Plus size={16} /> Create folder
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
