export function readableError(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function formatDate(value?: string | null) {
  if (!value) return "Not started";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

export function expiryLabel(value?: string | null) {
  if (!value) return "No expiry set";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const remainingMs = date.getTime() - Date.now();
  if (remainingMs <= 0) return `Expired · ${formatDate(value)}`;
  const hours = Math.floor(remainingMs / 3600000);
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  const remainingMinutes = Math.max(1, Math.ceil((remainingMs % 3600000) / 60000));
  const relative =
    days > 0
      ? `${days}d ${remainingHours}h left`
      : hours > 0
        ? `${hours}h ${remainingMinutes}m left`
        : `${remainingMinutes}m left`;
  return `${formatDate(value)} · ${relative}`;
}

export function ttlLabel(seconds: number) {
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} hr`;
  return `${Math.round(seconds / 86400)} days`;
}
