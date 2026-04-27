export type BotUserErrorOptions = {
  hint?: string;
  severity?: "error" | "warn";
  message?: string;
};

export class BotUserError extends Error {
  readonly title: string;
  readonly hint?: string;
  readonly severity: "error" | "warn";

  constructor(title: string, options: BotUserErrorOptions = {}) {
    const fallback = options.hint ? `${title} — ${options.hint}` : title;
    super(options.message ?? fallback);
    this.name = "BotUserError";
    this.title = title;
    this.hint = options.hint;
    this.severity = options.severity ?? "error";
  }
}

export function isBotUserError(value: unknown): value is BotUserError {
  return value instanceof BotUserError;
}
