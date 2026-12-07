import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { api, type MyRenewalRequest } from "../api";
import { formatDate, readableError } from "../lib/format";
import { useDialog } from "./DialogProvider";

const TIME_OPTIONS = [
  { value: "", label: "No extra time" },
  { value: "3600", label: "1 more hour" },
  { value: "21600", label: "6 more hours" },
  { value: "86400", label: "24 more hours" },
  { value: "604800", label: "7 more days" },
];

export function describeRenewal(request: {
  additionalAccesses: number;
  extendPostOpenBySeconds: number | null;
}) {
  const parts: string[] = [];
  if (request.additionalAccesses > 0) {
    parts.push(
      `${request.additionalAccesses} more open${request.additionalAccesses === 1 ? "" : "s"}`,
    );
  }
  if (request.extendPostOpenBySeconds) {
    const label = TIME_OPTIONS.find((o) => o.value === String(request.extendPostOpenBySeconds));
    parts.push(
      label ? label.label : `${Math.round(request.extendPostOpenBySeconds / 60)} more minutes`,
    );
  }
  return parts.join(" and ");
}

/**
 * Lets a reader ask the owner for more opens and/or more time, and lists
 * their renewal requests. Works without opening the share, because a reader
 * who has used up their opens can no longer open it.
 */
export default function RenewalRequestPanel({
  prefill,
}: {
  /** Filled in when opening a share fails because its open limit was reached. */
  prefill: { shareCode: string; passphrase: string } | null;
}) {
  const dialog = useDialog();
  const [shareCode, setShareCode] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [additionalAccesses, setAdditionalAccesses] = useState("1");
  const [extraTime, setExtraTime] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [requests, setRequests] = useState<MyRenewalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState("");

  useEffect(() => {
    if (!prefill) return;
    setShareCode(prefill.shareCode);
    setPassphrase(prefill.passphrase);
  }, [prefill]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listMyRenewalRequests();
      setRequests(result?.requests ?? []);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const opens = Number(additionalAccesses) || 0;
  const nothingRequested = opens <= 0 && !extraTime;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.createRenewalRequest(shareCode.trim(), {
        passphrase,
        additionalAccesses: Math.max(0, opens),
        ...(extraTime ? { extendPostOpenBySeconds: Number(extraTime) } : {}),
        ...(message.trim() ? { message: message.trim() } : {}),
      });
      setNotice("Renewal request sent. The owner will be notified and can approve or reject it.");
      setPassphrase("");
      setMessage("");
      await load();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(requestId: string) {
    const confirmed = await dialog.confirm({
      title: "Cancel renewal request?",
      message: "The owner will no longer be able to approve it.",
      confirmLabel: "Cancel request",
      cancelLabel: "Keep request",
      danger: true,
    });
    if (!confirmed) return;
    setCancellingId(requestId);
    setError("");
    try {
      await api.cancelRenewalRequest(requestId);
      setNotice("Renewal request cancelled.");
      await load();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setCancellingId("");
    }
  }

  return (
    <section className="reader-panel renewal-panel">
      <div className="reader-panel-title">
        <RefreshCw size={17} />
        <h2>Ask for more access</h2>
      </div>
      <p className="muted-note">
        Out of opens or running out of time? Ask the owner for more. You can only ask while your
        access window is still open; once it has expired, it can't be renewed.
      </p>
      {error && <div className="form-error">{error}</div>}
      {notice && <div className="form-notice">{notice}</div>}
      <form className="modal-form reader-form" onSubmit={submit}>
        <div className="form-row">
          <label>
            Share code
            <input
              required
              value={shareCode}
              onChange={(e) => setShareCode(e.target.value)}
              autoComplete="off"
              placeholder="Share code"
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
              autoComplete="off"
              placeholder="Share passphrase"
            />
          </label>
        </div>
        <div className="form-row">
          <label>
            Extra opens
            <input
              type="number"
              min="0"
              max="1000"
              value={additionalAccesses}
              onChange={(e) => setAdditionalAccesses(e.target.value)}
            />
          </label>
          <label>
            Extra time
            <select value={extraTime} onChange={(e) => setExtraTime(e.target.value)}>
              {TIME_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Message <span className="optional">OPTIONAL</span>
          <textarea
            rows={2}
            maxLength={500}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Tell the owner why you need more access"
          />
        </label>
        <button
          className="secondary-button"
          disabled={busy || !shareCode.trim() || !passphrase || nothingRequested}
        >
          {busy ? "Sending…" : "Send renewal request"}
        </button>
      </form>
      <div className="my-requests">
        <h3 className="renewal-list-title">My renewal requests</h3>
        {loading ? (
          <p className="muted-note">Loading your renewal requests…</p>
        ) : requests.length === 0 ? (
          <p className="muted-note">You have not asked for any renewals.</p>
        ) : (
          requests.map((request) => (
            <div className="my-request-row" key={request.id}>
              <div className="my-request-main">
                <strong>{describeRenewal(request)}</strong>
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
                  onClick={() => void cancel(request.id)}
                >
                  {cancellingId === request.id ? "Cancelling…" : "Cancel"}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
