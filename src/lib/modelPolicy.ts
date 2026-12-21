import { requireThat } from "./auth";

export type Usage = {
  model: string;
  input: number;
  output: number;
  estimatedUSD: number | null;
  ms: number;
};
type Rates = { input: number; output: number };

function rates(model: string): Rates | undefined {
  const config = JSON.parse(process.env.MODEL_PRICES_PER_MILLION || "{}");
  if (!Object.hasOwn(config, model)) return;
  const rate = config[model];
  requireThat(
    [rate.input, rate.output].every((n) => Number.isFinite(n) && n >= 0),
    "Invalid model pricing.",
  );
  return rate;
}
export function usage(
  model: string,
  input: number,
  output: number,
  ms: number,
): Usage {
  const rate = rates(model);
  return {
    model,
    input,
    output,
    ms,
    estimatedUSD: rate
      ? (input * rate.input + output * rate.output) / 1e6
      : null,
  };
}
export function checkPayload(payload: string) {
  requireThat(
    !/(?:[a-z][a-z0-9+.-]*:\/\/[^\s/"]+:[^\s/"]+@|(?:password|pwd|access[_ -]?token|api[_ -]?key)\s*[:=]|-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-|gsk_|AIza|dapi|ghp_)[\w-]{16,}|\bbearer\s+[\w.-]{12,})/i.test(
      payload,
    ),
    "Remove credentials or credential-like content before analysis.",
  );
  const secrets = new Set([
    "DATABASE_URL",
    "OPENAI_API_KEY",
    "GROQ_API_KEY",
    "GEMINI_API_KEY",
    "OLLAMA_API_KEY",
    "OPENROUTER_API_KEY",
    "EMBEDDING_API_KEY",
    "ADMIN_PASSWORD",
    "POSTGRES_PASSWORD",
  ]);
  for (const spec of Object.values(
    JSON.parse(process.env.SOURCE_REGISTRY || "{}"),
  ) as Record<string, string>[]) {
    for (const key of [spec.passwordEnv, spec.targetEnv, spec.caEnv])
      if (key) secrets.add(key);
  }
  for (const name of secrets) {
    const value = process.env[name];
    if (!value) continue;
    const pieces = [value];
    if (value.includes("://")) {
      try {
        const url = new URL(value);
        if (url.password) pieces.push(decodeURIComponent(url.password));
      } catch {
        throw Error("Invalid source secret");
      }
    }
    for (const piece of pieces)
      requireThat(
        !payload.includes(JSON.stringify(piece).slice(1, -1)),
        "The context contains protected connection information.",
      );
  }
}
export function checkBudget() {
  if (!process.env.MODEL_BUDGET_USD) return;
  const max = Number(process.env.MODEL_BUDGET_USD);
  // Conservative byte and schema envelopes, including retries and up to three reviews.
  const envelope = (name: string, input: number, output: number) => {
    const amount = usage(name, input, output, 0).estimatedUSD;
    requireThat(
      amount !== null,
      "Model pricing is required when enforcing spend limits.",
    );
    return amount;
  };
  const bound =
    2 *
      (1 + Number(process.env.AI_RETRIES || 1)) *
      envelope(
        process.env.PLANNING_MODEL!,
        Number(process.env.AI_CONTEXT_BYTES || 60000),
        3400,
      ) +
    (process.env.VERIFICATION_MODEL
      ? 3 *
        (1 + Number(process.env.AI_RETRIES || 1)) *
        envelope(
          process.env.VERIFICATION_MODEL,
          Number(process.env.AI_CONTEXT_BYTES || 60000),
          1200,
        )
      : 0);
  requireThat(
    Number.isFinite(max) && max >= bound,
    "Insufficient per-investigation spend budget.",
  );
}
