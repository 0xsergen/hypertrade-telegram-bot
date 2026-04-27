export type UserRecord = {
  telegramId: string;
  username?: string;
  walletAddress: `0x${string}`;
  encryptedKey: string;
  keyIv: string;
  keyTag: string;
  keySalt: string;
  isApproved: boolean;
};

export type StoredEncryptedValue = {
  encrypted: string;
  iv: string;
  tag: string;
};

export type UsageTier = "free" | "paid";

export type PendingTradeKind = "approve" | "order" | "close" | "cancel";

export type PendingTrade = {
  id: string;
  telegramId: string;
  kind: PendingTradeKind;
  action: unknown;
  summary: string;
  expiresAt: string;
};

export type OrderSide = "buy" | "sell";

export type OrderSizingMode = "base" | "notional";

export type ParsedOrder = {
  asset: string;
  side: OrderSide;
  sizingMode: OrderSizingMode;
  size?: string;
  notionalUsd?: string;
  price?: string;
  tif: "market" | "gtc";
};

export type FetchLike = typeof fetch;
