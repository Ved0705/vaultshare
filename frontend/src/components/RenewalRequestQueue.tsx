import { useCallback, useEffect, useState } from "react";
import { api, type OwnerRenewalRequest } from "../api";
import { expiryLabel, formatDate, readableError } from "../lib/format";
import { describeRenewal } from "./RenewalRequestPanel";

/** Owner view of renewal requests for one vault, with approve and reject. */
export default function RenewalRequestQueue({
  vaultId,
  onChanged,
}: {
  vaultId: string;
  /** Called after an approval, so the share list can refresh. */
  onChanged: () => void;
}) {
  const [requests, setRequests] = useState<OwnerRenewalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [responseMessage, setResponseMessage] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listOwnerRenewalRequests(vaultId);
      setRequests(result?.requests ?? []);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setLoading(false);
    }
  }, [vaultId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function review(request: OwnerRenewalRequest, decision: "APPROVE" | "REJECT") {
    setBusyId(request.id);
    setError("");
    setNotice("");
    try {
      await api.reviewRenewalRequest(
        vaultId,
        request.id,
        decision,
        responseMessage.trim() || undefined,
      );
      setNotice(
        decision === "APPROVE"
          ? `Approved: ${request.readerEmail} now has ${describeRenewal(request)}.`
          : "Renewal request rejected.",
      );
      setResponseMessage("");
      await load();
      if (decision === "APPROVE") onChanged();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusyId("");
    }
  }

  const pending = requests.filter((r) => r.status === "PENDING");

  return (
    <section className="detail-section approval-section">
      <div className="section-heading-inline">
        <h3>
          Renewal requests <span className="queue-count">{pending.length}</span>
        </h3>
        <span className="muted-note">
          Approving adds the requested opens and time to the reader's share.
        </span>
      </div>
      {error && <div className="form-error">{error}</div>}
      {notice && <div className="form-notice">{notice}</div>}
      {loading ? (
        <p className="muted-note">Loading renewal requests…</p>
      ) : requests.length === 0 ? (
        <p className="muted-note">No renewal requests for this vault.</p>
      ) : (
        requests.map((request) => (
          <div className="approval-row" key={request.id}>
            <div className="approval-main">
              <strong>{request.readerEmail}</strong>
              <span>
                Asks for {describeRenewal(request)}
                {request.message ? ` · “${request.message}”` : ""}
              </span>
              <small>
                {formatDate(request.requestedAt)} · {request.status} · used{" "}
                {request.share.successfulOpenCount}/{request.share.maxAccessCount} opens · access
                ends {expiryLabel(request.share.postOpenExpiresAt)}
              </small>
            </div>
            {request.status === "PENDING" && (
              <div className="approval-actions">
                <button
                  className="secondary-button"
                  disabled={!!busyId}
                  onClick={() => void review(request, "REJECT")}
                >
                  Reject
                </button>
                <button
                  className="primary-button"
                  disabled={!!busyId}
                  onClick={() => void review(request, "APPROVE")}
                >
                  Approve
                </button>
              </div>
            )}
          </div>
        ))
      )}
      {pending.length > 0 && (
        <label className="review-message-label">
          Optional response to reader
          <input
            value={responseMessage}
            maxLength={500}
            onChange={(e) => setResponseMessage(e.target.value)}
            placeholder="Add a short response"
          />
        </label>
      )}
    </section>
  );
}
