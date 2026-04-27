import { privateKeyToAccount } from "viem/accounts";
import type { FetchLike } from "../types/domain.js";
import { BotUserError } from "../lib/botUserError.js";

export type HyperliquidSignature = {
  r: `0x${string}`;
  s: `0x${string}`;
  v: number;
};

export type ExchangeBuildResponse = {
  hash?: string;
  nonce: number;
  action?: unknown;
  typedData?: {
    domain: Record<string, unknown>;
    types: Record<string, Array<{ name: string; type: string }>>;
    primaryType: string;
    message: Record<string, unknown>;
  };
  [key: string]: unknown;
};

export type HyperliquidOrderAction = {
  type: "order";
  orders: Array<{
    asset: string;
    side: "buy" | "sell";
    size: string;
    tif: "ioc" | "gtc" | "alo" | "market";
    price?: string;
  }>;
};

export type HyperliquidActionOptions = {
  slippage?: number;
};

export type HyperliquidPreflightResponse = {
  valid?: boolean;
  errors?: unknown;
  assetInfo?: unknown;
  estimatedFee?: unknown;
  isSpot?: boolean;
  [key: string]: unknown;
};

export class HyperliquidClient {
  constructor(
    private readonly options: {
      baseUrl?: string;
      fetch?: FetchLike;
    } = {}
  ) {}

  private get baseUrl(): string {
    return this.options.baseUrl ?? "https://send.hyperliquidapi.com";
  }

  private get fetchImpl(): FetchLike {
    return this.options.fetch ?? fetch;
  }

  async checkApproval(user: `0x${string}`): Promise<unknown> {
    return this.request(`/approval?user=${encodeURIComponent(user)}`, {
      method: "GET"
    });
  }

  async buildExchangeAction(action: unknown, options: HyperliquidActionOptions = {}): Promise<ExchangeBuildResponse> {
    return this.request("/exchange", {
      method: "POST",
      body: JSON.stringify(actionRequestBody(action, options))
    }) as Promise<ExchangeBuildResponse>;
  }

  async sendExchangeAction(input: {
    action: unknown;
    nonce: number;
    signature: HyperliquidSignature;
    options?: HyperliquidActionOptions;
  }): Promise<unknown> {
    return this.request("/exchange", {
      method: "POST",
      body: JSON.stringify({
        action: input.action,
        nonce: input.nonce,
        signature: input.signature,
        ...actionOptionsBody(input.options ?? {})
      })
    });
  }

  async preflight(action: unknown, options: HyperliquidActionOptions = {}): Promise<HyperliquidPreflightResponse> {
    return this.request("/preflight", {
      method: "POST",
      body: JSON.stringify(actionRequestBody(action, options))
    }) as Promise<HyperliquidPreflightResponse>;
  }

  async buildSignSend(input: {
    privateKey: `0x${string}`;
    action: unknown;
    options?: HyperliquidActionOptions;
  }): Promise<unknown> {
    const build = await this.buildExchangeAction(input.action, input.options);
    const signature = await signExchangeBuild(input.privateKey, build);
    return this.sendExchangeAction({
      action: build.action ?? input.action,
      nonce: build.nonce,
      signature,
      options: input.options
    });
  }

  async approveBuilderFee(privateKey: `0x${string}`, maxFeeRate = "1%"): Promise<unknown> {
    return this.buildSignSend({
      privateKey,
      action: {
        type: "approveBuilderFee",
        maxFeeRate
      }
    });
  }

  async getOpenOrders(user: `0x${string}`): Promise<unknown> {
    return this.request("/openOrders", {
      method: "POST",
      body: JSON.stringify({ user })
    });
  }

  private async request(path: string, init: RequestInit): Promise<unknown> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init.headers ?? {})
      }
    });
    const text = await response.text();
    const json = parseJson(text);
    if (!response.ok) {
      const message = extractApiError(json) ?? (text.trim() || response.statusText);
      throw new Error(`Hyperliquid API error (${response.status}): ${message}`);
    }
    return json;
  }
}

function actionRequestBody(action: unknown, options: HyperliquidActionOptions): Record<string, unknown> {
  return {
    action,
    ...actionOptionsBody(options)
  };
}

function actionOptionsBody(options: HyperliquidActionOptions): Record<string, unknown> {
  if (options.slippage === undefined) return {};
  return { slippage: options.slippage };
}

function parseJson(text: string): unknown {
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return {};
  }
}

export async function signExchangeBuild(
  privateKey: `0x${string}`,
  build: ExchangeBuildResponse
): Promise<HyperliquidSignature> {
  if (!build.typedData) {
    throw new Error("Hyperliquid build response did not include typedData for signing");
  }

  const account = privateKeyToAccount(privateKey);
  const signature = await account.signTypedData({
    domain: build.typedData.domain,
    types: build.typedData.types,
    primaryType: build.typedData.primaryType,
    message: build.typedData.message
  });

  return signaturePayloadToParts(signature);
}

export function signaturePayloadToParts(signature: `0x${string}`): HyperliquidSignature {
  const normalized = signature.slice(2);
  if (normalized.length !== 130) {
    throw new Error("Expected a 65-byte EVM signature");
  }
  const v = Number.parseInt(normalized.slice(128, 130), 16);
  return {
    r: `0x${normalized.slice(0, 64)}`,
    s: `0x${normalized.slice(64, 128)}`,
    v
  };
}

export function assertPreflightValid(preflight: HyperliquidPreflightResponse): void {
  const errors = preflightErrorMessages(preflight.errors);
  if (preflight.valid === false || errors.length > 0) {
    throw new BotUserError("Order failed preflight checks", {
      hint: errors.length > 0 ? errors.join("; ") : "Hyperliquid rejected the action without a reason. Try again or adjust the order.",
      severity: "warn"
    });
  }
}

export function preflightErrorMessages(errors: unknown): string[] {
  if (!errors) return [];
  if (Array.isArray(errors)) {
    return errors.map((error) => stringifyPreflightError(error)).filter(Boolean);
  }
  return [stringifyPreflightError(errors)].filter(Boolean);
}

function stringifyPreflightError(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const message = record.message ?? record.error ?? record.reason;
    if (typeof message === "string") return message;
    return JSON.stringify(record);
  }
  return String(error);
}

function extractApiError(payload: unknown): string | undefined {
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    const message = record.error ?? record.message;
    if (typeof message === "string") return message;
  }
  return undefined;
}
