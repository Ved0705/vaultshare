import { useState } from "react";
import { LoaderCircle, LockKeyhole, X } from "lucide-react";
import { api, type Folder as VaultFolder } from "../api";
import { readableError } from "../lib/format";

export default function CreateVaultModal({
  folders,
  onClose,
  onCreated,
}: {
  folders: VaultFolder[];
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const [ttl, setTtl] = useState("86400");
  const [policy, setPolicy] = useState<"DESTROY" | "REVOKE_ACCESS">("DESTROY");
  const [folderId, setFolderId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.createVault({
        name,
        description,
        content,
        overallTtlSeconds: Number(ttl),
        expiryPolicy: policy,
        folderId: folderId || null,
      });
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
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <div className="eyebrow">
              <span className="eyebrow-dot" /> NEW SECURE SPACE
            </div>
            <h2>Create a vault</h2>
            <p>Everything is encrypted before it is stored.</p>
          </div>
          <button className="icon-button" onClick={onClose}>
            <X size={19} />
          </button>
        </div>
        <form onSubmit={submit} className="modal-form">
          <label>
            Vault name
            <input
              required
              maxLength={150}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Project credentials"
            />
          </label>
          <label>
            Description <span className="optional">OPTIONAL</span>
            <input
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="A short note about this vault"
            />
          </label>
          <label>
            Private content
            <textarea
              required
              maxLength={900000}
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Add the note or secret you want to keep protected…"
            />
          </label>
          <div className="form-row">
            <label>
              Overall expiry
              <select value={ttl} onChange={(e) => setTtl(e.target.value)}>
                <option value="3600">1 hour</option>
                <option value="21600">6 hours</option>
                <option value="86400">24 hours</option>
                <option value="604800">7 days</option>
                <option value="2592000">30 days</option>
              </select>
            </label>
            <label>
              On expiry
              <select
                value={policy}
                onChange={(e) => setPolicy(e.target.value as "DESTROY" | "REVOKE_ACCESS")}
              >
                <option value="DESTROY">Destroy content</option>
                <option value="REVOKE_ACCESS">Revoke access</option>
              </select>
            </label>
          </div>
          {folders.length > 0 && (
            <label>
              Folder
              <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                <option value="">No folder</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              Cancel
            </button>
            <button className="primary-button" disabled={busy || !name.trim() || !content.trim()}>
              {busy ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <>
                  <LockKeyhole size={16} /> Create encrypted vault
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
