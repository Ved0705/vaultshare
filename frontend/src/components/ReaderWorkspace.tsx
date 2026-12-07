import { useDialog } from "./DialogProvider";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, KeyRound, ShieldCheck, FileText, Download, Inbox } from "lucide-react";
import { api, ApiError } from "../api";
import RenewalRequestPanel from "./RenewalRequestPanel";
import { readableError, formatDate, expiryLabel } from "../lib/format";

export default function ReaderWorkspace() {
  const dialog = useDialog();
  const [shareCode, setShareCode] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [opened, setOpened] = useState<import("../api").OpenedShare | null>(null);
  const [files, setFiles] = useState<import("../api").SharedVaultFile[]>([]);
  const [filesLoaded, setFilesLoaded] = useState(false);
  const [proposedContent, setProposedContent] = useState("");
  const [accessVaultId, setAccessVaultId] = useState("");
  const [accessMessage, setAccessMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [renewalPrefill, setRenewalPrefill] = useState<{
    shareCode: string;
    passphrase: string;
  } | null>(null);
  const [myRequests, setMyRequests] = useState<import("../api").MyAccessRequest[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState("");

  const loadMyRequests = useCallback(async () => {
    setRequestsLoading(true);
    try {
      const result = await api.listMyAccessRequests();
      setMyRequests(result?.requests ?? []);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setRequestsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMyRequests();
  }, [loadMyRequests]);

  async function cancelRequest(requestId: string) {
    if (
      !(await dialog.confirm({
        title: "Cancel access request?",
        message: "The owner will no longer be able to approve it.",
        confirmLabel: "Cancel request",
        cancelLabel: "Keep request",
        danger: true,
      }))
    )
      return;
    setCancellingId(requestId);
    setError("");
    setNotice("");
    try {
      await api.cancelAccessRequest(requestId);
      setNotice("Access request cancelled.");
      await loadMyRequests();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setCancellingId("");
    }
  }

  async function open(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setFiles([]);
    setFilesLoaded(false);
    setOpened(null);
    try {
      const result = await api.openShare(shareCode.trim(), passphrase);
      setOpened(result);
      setNotice("Share opened. Your access limits and expiry are enforced by the server.");
    } catch (err) {
      if (err instanceof ApiError && err.code === "ACCESS_LIMIT_REACHED") {
        // Pre-fill the renewal form so the reader can ask the owner for more opens.
        setRenewalPrefill({ shareCode: shareCode.trim(), passphrase });
        setError(
          "You have used all the opens for this share. You can ask the owner for more below, while your access window is still open.",
        );
      } else {
        setError(readableError(err));
      }
    } finally {
      setBusy(false);
    }
  }
  async function loadFiles() {
    setBusy(true);
    setError("");
    try {
      const result = await api.listSharedFiles(shareCode.trim(), passphrase);
      setFiles(result.files ?? []);
      setFilesLoaded(true);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }
  async function download(file: import("../api").SharedVaultFile) {
    setBusy(true);
    setError("");
    try {
      const blob = await api.downloadSharedFile(shareCode.trim(), file.id, passphrase);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.originalName || "download";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  function closeShare() {
    setOpened(null);
    setFiles([]);
    setFilesLoaded(false);
    setProposedContent("");
    setPassphrase("");
    setShareCode("");
    setNotice(
      "Share view closed. The displayed content and entered credentials were cleared from this workspace.",
    );
    setError("");
  }
  async function submitWrite(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.createWriteRequest(shareCode.trim(), {
        proposedContent,
        passphrase,
      });
      setNotice(
        `Write proposal submitted (${result.status}). The vault owner must approve it before any change takes effect.`,
      );
      setProposedContent("");
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }
  async function requestAccess(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api.requestVaultAccess(
        accessVaultId.trim(),
        accessMessage.trim() || undefined,
      );
      setNotice(
        `Access request submitted (${result.request.status}). The vault owner will be notified.`,
      );
      setAccessVaultId("");
      setAccessMessage("");
      await loadMyRequests();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" /> SECURE READER SPACE
          </div>
          <h1>
            Shared with <em>you.</em>
          </h1>
          <p className="page-subtitle">
            Open a vault using the share code and passphrase provided by its owner.
          </p>
        </div>
      </section>
      {error && <div className="form-error reader-alert">{error}</div>}
      {notice && <div className="form-notice reader-alert">{notice}</div>}
      <div className="reader-grid">
        <section className="reader-panel">
          <div className="reader-panel-title">
            <KeyRound size={17} />
            <h2>Open a shared vault</h2>
          </div>
          <form className="modal-form reader-form" onSubmit={open}>
            <label>
              Share code
              <input
                required
                value={shareCode}
                onChange={(e) => setShareCode(e.target.value)}
                placeholder="Paste the 32-character share code"
                autoComplete="off"
              />
            </label>
            <label>
              Share passphrase
              <input
                required
                type="password"
                maxLength={128}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter the passphrase"
                autoComplete="off"
              />
            </label>
            <button className="primary-button" disabled={busy || !shareCode.trim() || !passphrase}>
              {busy ? "Opening…" : "Verify & open share"} <ArrowRight size={15} />
            </button>
          </form>
        </section>
        <section className="reader-panel request-panel">
          <div className="reader-panel-title">
            <ShieldCheck size={17} />
            <h2>Request access</h2>
          </div>
          <p className="muted-note">
            If you have a vault ID but no active share, you can ask its owner for READ access.
          </p>
          <form className="modal-form reader-form" onSubmit={requestAccess}>
            <label>
              Vault ID
              <input
                required
                value={accessVaultId}
                onChange={(e) => setAccessVaultId(e.target.value)}
                placeholder="Vault UUID"
              />
            </label>
            <label>
              Message <span className="optional">OPTIONAL</span>
              <textarea
                rows={2}
                maxLength={500}
                value={accessMessage}
                onChange={(e) => setAccessMessage(e.target.value)}
                placeholder="Tell the owner why you need access"
              />
            </label>
            <button className="secondary-button" disabled={busy || !accessVaultId.trim()}>
              Send access request
            </button>
          </form>
          <div className="my-requests">
            <div className="reader-panel-title">
              <Inbox size={17} />
              <h2>My access requests</h2>
            </div>
            {requestsLoading ? (
              <p className="muted-note">Loading your requests…</p>
            ) : myRequests.length === 0 ? (
              <p className="muted-note">You have not requested access to any vaults.</p>
            ) : (
              myRequests.map((request) => (
                <div className="my-request-row" key={request.id}>
                  <div className="my-request-main">
                    <strong title={request.vaultId}>Vault {request.vaultId.slice(0, 8)}…</strong>
                    <span>
                      Requested {formatDate(request.requestedAt)}
                      {request.responseMessage ? ` · Owner: ${request.responseMessage}` : ""}
                    </span>
                  </div>
                  <span
                    className={`status-pill ${request.status === "PENDING" || request.status === "APPROVED" ? "active" : "revoked"}`}
                  >
                    <span />
                    {request.status.toLowerCase()}
                  </span>
                  {request.status === "PENDING" && (
                    <button
                      className="secondary-button"
                      disabled={cancellingId === request.id}
                      onClick={() => void cancelRequest(request.id)}
                    >
                      {cancellingId === request.id ? "Cancelling…" : "Cancel"}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
      <RenewalRequestPanel prefill={renewalPrefill} />
      {opened && (
        <section className="reader-opened">
          <div className="reader-opened-head">
            <div>
              <div className="eyebrow">
                <span className="eyebrow-dot" /> VERIFIED SHARE
              </div>
              <h2>Shared vault content</h2>
            </div>
            <div className="reader-session-actions">
              <span className="status-pill active">
                <span /> OPENED
              </span>
              <button className="secondary-button" onClick={closeShare}>
                Close share
              </button>
            </div>
          </div>
          <div className="reader-stats">
            <div>
              <span>Permissions</span>
              <strong>{opened.permissions.join(" + ")}</strong>
            </div>
            <div>
              <span>Successful opens</span>
              <strong>{opened.successfulOpenCount}</strong>
            </div>
            <div>
              <span>Remaining opens</span>
              <strong>{opened.remainingAccesses}</strong>
            </div>
            <div>
              <span>Reader access ends</span>
              <strong>{expiryLabel(opened.postOpenExpiresAt)}</strong>
            </div>
            <div>
              <span>Vault overall expiry</span>
              <strong>{expiryLabel(opened.vaultExpiresAt)}</strong>
            </div>
          </div>
          {opened.permissions.includes("READ") ? (
            <>
              <h3>Protected content</h3>
              <pre className="vault-content-preview">
                {opened.content ?? "No readable content was returned."}
              </pre>
              <div className="section-heading-inline reader-files-heading">
                <h3>Shared files</h3>
                <button
                  className="secondary-button"
                  onClick={() => void loadFiles()}
                  disabled={busy}
                >
                  <FileText size={15} /> Load shared files
                </button>
              </div>
              {files.map((file) => (
                <div className="file-row" key={file.id}>
                  <span>
                    <FileText size={16} />
                    {file.originalName}
                  </span>
                  <button
                    className="icon-button"
                    title="Download shared file"
                    disabled={busy}
                    onClick={() => void download(file)}
                  >
                    <Download size={15} />
                  </button>
                </div>
              ))}
              {filesLoaded && files.length === 0 && (
                <p className="muted-note">No files are currently shared with you.</p>
              )}
            </>
          ) : (
            <p className="muted-note">
              This is a WRITE-only share. Original vault content is not disclosed to you.
            </p>
          )}
          {opened.permissions.includes("WRITE") && (
            <form className="modal-form write-proposal" onSubmit={submitWrite}>
              <h3>Propose a change</h3>
              <p className="muted-note">
                Your proposal is encrypted and sent to the owner for approval. It does not modify
                the original vault unless approved.
              </p>
              <label>
                Proposed content
                <textarea
                  required
                  rows={6}
                  maxLength={900000}
                  value={proposedContent}
                  onChange={(e) => setProposedContent(e.target.value)}
                  placeholder="Enter the complete proposed replacement content…"
                />
              </label>
              <button className="primary-button" disabled={busy || !proposedContent.trim()}>
                Submit for owner approval
              </button>
            </form>
          )}
        </section>
      )}
    </>
  );
}
