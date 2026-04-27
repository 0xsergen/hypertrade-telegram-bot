import { InlineKeyboard } from "grammy";

export function walletSetupKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Create New Wallet", "wallet:create")
    .text("Import Wallet", "wallet:import");
}

export function mainMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Positions", "menu:positions").text("Balance", "menu:balance").row()
    .text("Top markets", "menu:top10").text("Ask AI", "menu:ask").row()
    .text("Help", "menu:help");
}

export function confirmTradeKeyboard(intentId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Confirm", `trade:confirm:${intentId}`)
    .text("❌ Cancel", `trade:cancel:${intentId}`);
}

const LEVERAGE_LEVELS = [1, 3, 5, 10, 20, 25] as const;

export function leverageAndConfirmKeyboard(intentId: string, currentLeverage: number): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const lvl of LEVERAGE_LEVELS) {
    kb.text(lvl === currentLeverage ? `[${lvl}×]` : `${lvl}×`, `trade:leverage:${intentId}:${lvl}`);
  }
  kb.row()
    .text("✅ Confirm", `trade:confirm:${intentId}`)
    .text("❌ Cancel", `trade:cancel:${intentId}`);
  return kb;
}

export type PositionButton = {
  asset: string;
  side: "LONG" | "SHORT";
  size: string;
  unrealizedPnl?: number;
  entryPx?: string;
  positionValue?: string;
  roe?: string;
};

export function closePositionPickerKeyboard(positions: PositionButton[], callbackPrefix = "close:pick"): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const pos of positions) {
    const emoji = pos.side === "LONG" ? "🟢" : "🔴";
    const pnlSign = (pos.unrealizedPnl ?? 0) >= 0 ? "+" : "";
    const pnlLabel = pos.unrealizedPnl !== undefined ? ` · uPNL ${pnlSign}$${Math.abs(pos.unrealizedPnl).toFixed(2)}` : "";
    kb.text(`${emoji} ${pos.asset} ${pos.side} ${pos.size}${pnlLabel}`, `${callbackPrefix}:${pos.asset}`).row();
  }
  return kb;
}

export const POPULAR_TRADE_ASSETS = ["BTC", "ETH", "SOL", "HYPE", "AVAX", "DOGE"] as const;
export const POPULAR_WHALE_ASSETS = ["BTC", "ETH", "SOL", "HYPE", "AVAX", "DOGE"] as const;
export const QUICK_AMOUNTS_USD = [25, 100, 500, 1000] as const;

export function tradeAssetPickerKeyboard(side: "buy" | "sell"): InlineKeyboard {
  const kb = new InlineKeyboard();
  const assets = POPULAR_TRADE_ASSETS;
  for (let i = 0; i < assets.length; i += 3) {
    const row = assets.slice(i, i + 3);
    for (const a of row) kb.text(a, `${side}:asset:${a}`);
    kb.row();
  }
  kb.text("✏️ Custom asset...", `${side}:asset:custom`);
  return kb;
}

export function tradeAmountPickerKeyboard(side: "buy" | "sell", asset: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const amt of QUICK_AMOUNTS_USD) {
    kb.text(`$${amt}`, `${side}:exec:${asset}:${amt}`);
  }
  kb.row().text("✏️ Custom amount...", `${side}:amount:custom:${asset}`);
  return kb;
}

export function whalesAssetPickerKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard();
  const assets = POPULAR_WHALE_ASSETS;
  for (let i = 0; i < assets.length; i += 3) {
    const row = assets.slice(i, i + 3);
    for (const a of row) kb.text(a, `whales:asset:${a}`);
    kb.row();
  }
  kb.text("✏️ Custom asset...", "whales:asset:custom");
  return kb;
}

export function intelLegendKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("ℹ️ What do these symbols mean?", "intel:legend");
}
