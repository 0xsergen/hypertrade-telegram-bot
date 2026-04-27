import type { AppDatabase } from "../db/database.js";

export type PremiumCommand = "pnl" | "whales" | "ask" | "digest";

export type PremiumGateResult = {
  allowed: boolean;
  costUsd: number;
  provider: "local-stub";
  message?: string;
};

export interface PremiumGate {
  authorize(input: { telegramId: string; command: PremiumCommand }): Promise<PremiumGateResult>;
}

export class LocalPremiumGate implements PremiumGate {
  constructor(private readonly database: AppDatabase) {}

  async authorize(input: { telegramId: string; command: PremiumCommand }): Promise<PremiumGateResult> {
    this.database.recordUsage({
      telegramId: input.telegramId,
      command: input.command,
      tier: "paid",
      costUsd: 0
    });

    return {
      allowed: true,
      costUsd: 0,
      provider: "local-stub",
      message: "Premium command (free during the hackathon demo)."
    };
  }
}
