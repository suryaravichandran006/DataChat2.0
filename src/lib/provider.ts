import OpenAI from "openai";
import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import { checkPayload, usage } from "./modelPolicy";
import { Notice, requireThat } from "./auth";

// Each service accepts the chat completions wire format. Configuration is operator-owned.
const providers = {
  openai: ["https://api.openai.com/v1", "OPENAI_API_KEY"],
  groq: ["https://api.groq.com/openai/v1", "GROQ_API_KEY"],
  gemini: [
    "https://generativelanguage.googleapis.com/v1beta/openai",
    "GEMINI_API_KEY",
  ],
  openrouter: ["https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"],
  ollama: ["http://127.0.0.1:11434/v1", "OLLAMA_API_KEY"],
} as const;
const providerNames = z.enum([
  "openai",
  "groq",
  "gemini",
  "openrouter",
  "ollama",
]);
export function settings() {
  const provider = providerNames.parse(process.env.AI_PROVIDER || "openai");
  const [base, key] = providers[provider];
  const url = new URL(
    process.env[provider.toUpperCase() + "_BASE_URL"] || base,
  );
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  requireThat(
    !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === "https:" ||
        (provider === "ollama" && loopback && url.protocol === "http:")),
    "Invalid model endpoint.",
  );
  const apiKey =
    process.env[key] || (provider === "ollama" ? "ollama" : undefined);
  return { provider, baseURL: url.href, apiKey };
}
export const modelName = () =>
  (process.env.MODEL_EXPOSURE === "ALLOWED" &&
    settings().apiKey &&
    process.env.PLANNING_MODEL) ||
  "Local";
const nextSlot = new Map<string, number>();
export function limit(key: string, fallback: number, min = 1) {
  const n = Number(process.env[key] || fallback);
  requireThat(Number.isSafeInteger(n) && n >= min, "Invalid model limit.");
  return n;
}
export async function structured<T>(
  schema: z.ZodType<T>,
  name: string,
  model: string,
  instructions: string,
  input: string,
  output: number,
  signal: AbortSignal,
) {
  requireThat(modelName() !== "Local");
  const { provider, baseURL, apiKey } = settings();
  checkPayload(input);
  const mode = z
    .enum(["schema", "tool", "json"])
    .parse(process.env.AI_OUTPUT_MODE || "schema");
  const effort = z
    .enum(["low", "medium", "high"])
    .optional()
    .parse(process.env.AI_REASONING || undefined);
  const { properties, ...rest } = z.toJSONSchema(schema, { target: "draft-7" });
  delete rest.$schema;
  // Strip array/numeric cardinality bounds from the wire grammar so constrained
  // decoders (e.g. Gemini) do not explode state counts; Zod still enforces every
  // exact bound strictly on the returned payload via schema.safeParse below.
  const relaxGrammar = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(relaxGrammar);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        if (
          [
            "minimum",
            "maximum",
            "exclusiveMinimum",
            "exclusiveMaximum",
            "minItems",
            "maxItems",
            "minLength",
            "maxLength",
          ].includes(k)
        )
          continue;
        out[k] = relaxGrammar(v);
      }
      return out;
    }
    return node;
  };
  const parameters = relaxGrammar({ ...rest, properties }) as Record<
    string,
    unknown
  >;
  const max = Math.min(output, limit("AI_OUTPUT_TOKENS", output));
  const system =
    mode === "json"
      ? instructions + " Output JSON matching " + JSON.stringify(parameters)
      : instructions;
  const promptBytes = Buffer.byteLength(
    system + input + JSON.stringify(parameters),
  );
  requireThat(
    promptBytes <= limit("AI_CONTEXT_BYTES", 60000),
    "Model context budget exceeded.",
  );
  const sdk = new OpenAI({
    apiKey,
    baseURL,
    timeout: limit("AI_TIMEOUT_MS", 20000),
    maxRetries: 0,
    fetchOptions: { redirect: "error" },
  });
  const body: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: input },
    ],
    max_completion_tokens: max,
    ...(mode === "tool"
      ? {
          tools: [
            {
              type: "function",
              function: {
                name,
                description: "Return a validated operation to the application",
                parameters,
              },
            },
          ],
          tool_choice: { type: "function", function: { name } },
        }
      : {
          response_format:
            mode === "json"
              ? { type: "json_object" }
              : {
                  type: "json_schema",
                  json_schema: { name, strict: true, schema: parameters },
                },
        }),
    ...(effort && provider !== "openrouter"
      ? { reasoning_effort: effort }
      : {}),
    ...(provider === "openai" ? { store: false } : {}),
  };
  if (provider === "openrouter")
    Object.assign(body, {
      provider: { data_collection: "deny", require_parameters: true },
      ...(effort ? { reasoning: { effort } } : {}),
    });
  const start = Date.now();
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const slot = Math.max(Date.now(), nextSlot.get(provider) || 0);
    nextSlot.set(provider, slot + 60000 / limit("AI_RPM", 30));
    if (slot > Date.now())
      await delay(slot - Date.now(), undefined, { signal });
    try {
      const result = await sdk.chat.completions.create(body, { signal });
      const choice = result.choices[0];
      const call = choice?.message.tool_calls?.[0];
      requireThat(
        choice && ["stop", "tool_calls"].includes(choice.finish_reason),
        "Incomplete model response.",
      );
      if (mode === "tool")
        requireThat(
          choice.message.tool_calls?.length === 1 &&
            call?.type === "function" &&
            call.function.name === name,
          "Unexpected model tool.",
        );
      const raw =
        mode === "tool" && call?.type === "function"
          ? call.function.arguments
          : choice.message.content;
      requireThat(raw, "No structured model response.");
      const u = result.usage;
      requireThat(
        u && u.total_tokens <= limit("AI_TOKEN_BUDGET", 20000),
        "Missing usage or token budget exceeded.",
      );
      const parsed = schema.safeParse(JSON.parse(raw));
      requireThat(
        parsed.success,
        "Model response did not satisfy the tool schema.",
      );
      return {
        value: parsed.data,
        tokens: u.total_tokens,
        usage: usage(
          model,
          u.prompt_tokens,
          u.completion_tokens,
          Date.now() - start,
        ),
      };
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Notice) throw error;
      const status =
        error instanceof OpenAI.APIError ? error.status : undefined;
      const invalid =
        error instanceof OpenAI.APIError &&
        error.code === "json_validate_failed";
      if (invalid)
        body.messages[0] = {
          role: "system",
          content:
            system +
            " A prior generation failed schema validation. Include all required keys and only enum values from this schema: " +
            JSON.stringify(parameters),
        };
      const retry =
        error instanceof OpenAI.APIError &&
        (invalid ||
          status === 429 ||
          status === 408 ||
          !status ||
          status >= 500);
      if (!retry || attempt >= limit("AI_RETRIES", 1, 0))
        throw new Notice(
          "Model request failed (" +
            (status || "transport or response format") +
            ").",
        );
      const seconds = Number(error.headers?.get("retry-after"));
      await delay(
        Math.max(
          500 * 2 ** attempt,
          Number.isFinite(seconds) ? seconds * 1000 : 0,
        ),
        undefined,
        { signal },
      );
    }
  }
}
