export function formatPrice(value: unknown): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "—";
  if (numeric === 0) return "$0";
  const abs = Math.abs(numeric);
  if (abs >= 1_000_000) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 }).format(numeric);
  }
  const fractionDigits = abs >= 1000 ? 2 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }).format(numeric);
}

export function formatSize(value: unknown, asset?: string): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "—";
  const abs = Math.abs(numeric);
  const fractionDigits = abs >= 1000 ? 2 : abs >= 1 ? 4 : abs >= 0.01 ? 5 : 8;
  const formatted = trimTrailingZeros(numeric.toFixed(fractionDigits));
  return asset ? `${formatted} ${asset}` : formatted;
}

export function formatPercent(value: unknown, fractionDigits = 2): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "—";
  return `${(numeric * 100).toFixed(fractionDigits)}%`;
}

export function formatBasisPoints(value: unknown): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "—";
  return `${(numeric * 10_000).toFixed(1)} bps`;
}

function trimTrailingZeros(input: string): string {
  if (!input.includes(".")) return input;
  return input.replace(/\.?0+$/, "");
}
