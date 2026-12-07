import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expiryLabel, formatDate, readableError, ttlLabel } from "./format";

describe("readableError", () => {
  it("uses the message of an Error", () => {
    expect(readableError(new Error("Vault not found"))).toBe("Vault not found");
  });
  it("falls back to a generic message for anything else", () => {
    expect(readableError("boom")).toBe("Something went wrong. Please try again.");
  });
});

describe("formatDate", () => {
  it("says 'Not started' for empty values", () => {
    expect(formatDate(null)).toBe("Not started");
    expect(formatDate(undefined)).toBe("Not started");
  });
  it("returns a dash for invalid dates", () => {
    expect(formatDate("not-a-date")).toBe("—");
  });
  it("formats valid dates", () => {
    const expected = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
      new Date("2026-03-04T10:00:00Z"),
    );
    expect(formatDate("2026-03-04T10:00:00Z")).toBe(expected);
  });
});

describe("ttlLabel", () => {
  it.each([
    [60, "1 min"],
    [1800, "30 min"],
    [3600, "1 hr"],
    [21600, "6 hr"],
    [86400, "1 days"],
    [604800, "7 days"],
  ])("%i seconds -> %s", (seconds, label) => {
    expect(ttlLabel(seconds)).toBe(label);
  });
});

describe("expiryLabel", () => {
  const now = new Date("2026-06-01T12:00:00Z");
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());

  const inMs = (ms: number) => new Date(now.getTime() + ms).toISOString();

  it("handles missing and invalid values", () => {
    expect(expiryLabel(null)).toBe("No expiry set");
    expect(expiryLabel("nope")).toBe("—");
  });
  it("marks past dates as expired", () => {
    expect(expiryLabel(inMs(-1000))).toMatch(/^Expired · /);
  });
  it("shows minutes when under an hour is left", () => {
    expect(expiryLabel(inMs(25 * 60_000))).toMatch(/ · 25m left$/);
  });
  it("shows hours and minutes when under a day is left", () => {
    expect(expiryLabel(inMs(3 * 3_600_000 + 15 * 60_000))).toMatch(/ · 3h 15m left$/);
  });
  it("shows days and hours when more than a day is left", () => {
    expect(expiryLabel(inMs(2 * 86_400_000 + 5 * 3_600_000))).toMatch(/ · 2d 5h left$/);
  });
});
