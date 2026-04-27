export function shortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function formatUsd(value: unknown): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "$0";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: Math.abs(numeric) >= 1_000_000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(numeric) >= 1_000 ? 1 : 2
  }).format(numeric);
}

export function formatTimestamp(value: unknown, mode: "short" | "relative" = "short"): string {
  if (value === null || value === undefined || value === "") return "—";
  const raw = String(value).replace(" ", "T").replace(/\.\d+$/, "").replace(/Z?$/, "Z");
  const date = new Date(raw);
  if (isNaN(date.getTime())) return String(value).slice(0, 16);
  if (mode === "relative") {
    const diffMins = Math.floor((Date.now() - date.getTime()) / 60_000);
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return `${Math.floor(diffHours / 24)}d ago`;
  }
  const month = date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const day = date.getUTCDate();
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${month} ${day}, ${hh}:${mm}`;
}

export function formatOpenInterest(value: unknown): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric === 0) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: numeric >= 1_000_000 ? "compact" : "standard",
    maximumFractionDigits: numeric >= 1_000 ? 1 : 2
  }).format(numeric);
}

export function asErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
