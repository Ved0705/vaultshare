import { useState } from "react";
import { X, Copy } from "lucide-react";
import { api, type Vault } from "../api";
import { readableError } from "../lib/format";

export default function ShareVaultModal({
  vault,
  onClose,
  onCreated,
}: {
  vault: Vault;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [readerEmail, setReaderEmail] = useState("");
  const [permissions, setPermissions] = useState<("READ" | "WRITE")[]>(["READ"]);
  const [maxAccessCount, setMaxAccessCount] = useState("5");
  const [postOpenTtlSeconds, setPostOpenTtlSeconds] = useState("86400");
  const [passphrase, setPassphrase] = useState("");
  const [shareCode, setShareCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function generate() {
    setBusy(true);
    setError("");
    try {
      const result = await api.generateSharePassphrase(vault.id);
      setPassphrase(result.passphrase);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api.createShare(vault.id, {
        readerEmail: readerEmail.trim(),
        permissions,
        maxAccessCount: Number(maxAccessCount),
        postOpenTtlSeconds: postOpenTtlSeconds ? Number(postOpenTtlSeconds) : null,
        passphrase,
      });
      setShareCode(result.shareCode);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }
  function togglePermission(permission: "READ" | "WRITE") {
    setPermissions((current) =>
      current.includes(permission)
        ? current.filter((p) => p !== permission)
        : [...current, permission],
    );
  }
  return (
    <div
      className="modal-backdrop nested-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card small-modal">
        <div className="modal-header">
          <div>
            <div className="eyebrow">CONTROLLED ACCESS</div>
            <h2>Share {vault.name}</h2>
            <p>Only share with a verified VaultShare account.</p>
          </div>
          <button className="icon-button" onClick={onClose}>
            <X size={19} />
          </button>
        </div>
        {shareCode ? (
          <div className="share-created">
            <p>Share created successfully.</p>
            <label>Share code</label>
            <div className="copy-value">
              {shareCode}
              <button
                className="icon-button"
                onClick={() => void navigator.clipboard.writeText(shareCode)}
              >
                <Copy size={15} />
              </button>
            </div>
            <label>Passphrase</label>
            <div className="copy-value">
              {passphrase}
              <button
                className="icon-button"
                onClick={() => void navigator.clipboard.writeText(passphrase)}
              >
                <Copy size={15} />
              </button>
            </div>
            <p className="muted-note">
              Send both values to the reader through a separate secure channel. The passphrase
              cannot be retrieved later.
            </p>
            <button
              className="primary-button"
              onClick={() => {
                onCreated();
                onClose();
              }}
            >
              Done
            </button>
          </div>
        ) : (
          <form className="modal-form" onSubmit={submit}>
            <label>
              Reader email
              <input
                required
                type="email"
                maxLength={320}
                autoComplete="off"
                value={readerEmail}
                onChange={(e) => setReaderEmail(e.target.value)}
                placeholder="reader@example.com"
              />
            </label>
            <p className="muted-note">
              The reader needs a verified VaultShare account using this email address.
            </p>
            <div className="permission-options">
              <label>
                <input
                  type="checkbox"
                  checked={permissions.includes("READ")}
                  onChange={() => togglePermission("READ")}
                />{" "}
                READ
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={permissions.includes("WRITE")}
                  onChange={() => togglePermission("WRITE")}
                />{" "}
                WRITE
              </label>
            </div>
            <div className="form-row">
              <label>
                Maximum opens
                <input
                  type="number"
                  min="1"
                  max="1000"
                  required
                  value={maxAccessCount}
                  onChange={(e) => setMaxAccessCount(e.target.value)}
                />
              </label>
              <label>
                Post-open TTL
                <select
                  value={postOpenTtlSeconds}
                  onChange={(e) => setPostOpenTtlSeconds(e.target.value)}
                >
                  <option value="3600">1 hour</option>
                  <option value="21600">6 hours</option>
                  <option value="86400">24 hours</option>
                  <option value="604800">7 days</option>
                  <option value="">No per-reader TTL</option>
                </select>
              </label>
            </div>
            <label>
              Share passphrase
              <input
                required
                minLength={12}
                maxLength={128}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Generate or enter a strong passphrase"
              />
            </label>
            <button
              type="button"
              className="secondary-button"
              onClick={() => void generate()}
              disabled={busy}
            >
              Generate secure passphrase
            </button>
            {error && <div className="form-error">{error}</div>}
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={onClose}>
                Cancel
              </button>
              <button
                className="primary-button"
                disabled={busy || !readerEmail.trim() || !passphrase || permissions.length === 0}
              >
                {busy ? "Creating…" : "Create share"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
