/**
 * Optional BYOK adapter for an OpenAI-compatible chat endpoint, configured with AI.Config(key).
 *
 * Contract:
 * - The deterministic @augeron/core analyzers always produce the result. This adapter only adds an
 *   advisory "AI.Review" log entry after Spec.Audit. It never changes flags, text, or history.
 * - Without a key, or offline, or on any failure (HTTP error, timeout, bad JSON), review() returns
 *   a reason string and the workbench keeps the deterministic output.
 * - The key lives in memory for this page session only. It is not written to localStorage, the
 *   repo, or any log. The request goes to the configured endpoint, and the document text is sent
 *   with it, so the user must opt in with AI.Config.
 */

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-4o-mini";
const TIMEOUT_MS = 15_000;
const MAX_DOCUMENT_CHARS = 12_000;
const MAX_REVIEW_CHARS = 4_000;

interface LlmSettings {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
}

let settings: LlmSettings | null = null;

/** Sets or clears the session key. An empty or null value clears it. The key is never echoed back. */
export function setLlmKey(key: string | null): void {
  const trimmed = key?.trim() ?? "";
  settings = trimmed === "" ? null : { apiKey: trimmed, baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL };
}

export function isLlmConfigured(): boolean {
  return settings !== null;
}

export function llmEndpoint(): string | null {
  return settings ? settings.baseUrl : null;
}

export type LlmReview =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string };

function extractContent(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || !("choices" in payload)) return null;
  const choices: unknown = payload.choices;
  if (!Array.isArray(choices)) return null;
  const first: unknown = choices[0];
  if (typeof first !== "object" || first === null || !("message" in first)) return null;
  const message: unknown = first.message;
  if (typeof message !== "object" || message === null || !("content" in message)) return null;
  return typeof message.content === "string" ? message.content : null;
}

/**
 * Asks the configured model for a short review of an audit. Never throws.
 * The prompt asks for review notes only, so the model cannot change the deterministic flags.
 */
export async function reviewAudit(markdown: string, deterministicReport: string): Promise<LlmReview> {
  const current = settings;
  if (!current) return { ok: false, reason: "No AI.Config key set. Deterministic analyzers only." };
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, reason: "Offline. Deterministic analyzers only." };
  }

  const document = markdown.length > MAX_DOCUMENT_CHARS ? markdown.slice(0, MAX_DOCUMENT_CHARS) : markdown;
  try {
    const response = await fetch(`${current.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${current.apiKey}`,
      },
      body: JSON.stringify({
        model: current.model,
        temperature: 0,
        messages: [
          {
            role: "system",
            content:
              "You review a technical specification for gaps a human reviewer should check. " +
              "Reply with at most six short bullet points. Do not restate the deterministic findings. " +
              "Do not rewrite the document.",
          },
          {
            role: "user",
            content: `Deterministic audit:\n${deterministicReport}\n\nDocument:\n${document}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) {
      return { ok: false, reason: `Endpoint returned HTTP ${response.status}. Deterministic analyzers only.` };
    }

    const content = extractContent((await response.json()) as unknown);
    if (content === null || content.trim() === "") {
      return { ok: false, reason: "Endpoint returned no review text. Deterministic analyzers only." };
    }
    const text = content.trim();
    return { ok: true, text: text.length > MAX_REVIEW_CHARS ? `${text.slice(0, MAX_REVIEW_CHARS)}…` : text };
  } catch {
    // Network failure, timeout, or invalid JSON. The message is generic so it cannot leak the key.
    return { ok: false, reason: "Request failed or timed out. Deterministic analyzers only." };
  }
}

// In-browser NLI pass for AI.Nli. It scores only the pairs that @augeron/core chose, and it never changes a flag.
// The package is imported with import() inside loadNliScorer, so the main bundle stays small until AI.Nli runs.

const NLI_MODEL_ID = "Xenova/nli-deberta-v3-xsmall";
const NLI_TIMEOUT_MS = 180_000;

/** Returns the contradiction probability (0 to 1) for one premise and hypothesis pair. */
export type NliScorer = (premise: string, hypothesis: string) => Promise<number>;

export type NliRun =
  | { readonly ok: true; readonly scores: number[] }
  | { readonly ok: false; readonly reason: string };

let nliScorer: NliScorer | null = null;

/** Sets the scorer, or clears it with null. A test passes a fake scorer here, so no model downloads. */
export function setNliScorer(scorer: NliScorer | null): void {
  nliScorer = scorer;
}

/** True once a scorer is ready in this page, so the next run needs no download. */
export function isNliReady(): boolean {
  return nliScorer !== null;
}

/**
 * The output index of the label named "contradiction" (any letter case) in the model config's id2label map.
 * Throws when the map has no such label, so the run fails with a reason instead of scoring the wrong class.
 */
function contradictionIndex(config: unknown): number {
  if (typeof config !== "object" || config === null || !("id2label" in config)) {
    throw new Error("model config has no id2label");
  }
  const labels: unknown = config.id2label;
  if (typeof labels !== "object" || labels === null) throw new Error("model config has no id2label");
  const hit = Object.entries(labels).find(([, label]) => typeof label === "string" && label.toLowerCase() === "contradiction");
  if (!hit) throw new Error("model has no contradiction label");
  const index = Number(hit[0]);
  if (!Number.isInteger(index) || index < 0) throw new Error("bad contradiction index");
  return index;
}

async function loadNliScorer(): Promise<NliScorer> {
  const { AutoTokenizer, AutoModelForSequenceClassification } = await import("@huggingface/transformers");
  const tokenizer = await AutoTokenizer.from_pretrained(NLI_MODEL_ID);
  // q8 is the quantized ONNX file. The browser caches it after the first download.
  const model = await AutoModelForSequenceClassification.from_pretrained(NLI_MODEL_ID, { dtype: "q8" });
  const contradiction = contradictionIndex(model.config);
  return async (premise, hypothesis) => {
    // The text-classification pipeline takes one string per item, so the pair is encoded here.
    const { logits } = await model(tokenizer(premise, { text_pair: hypothesis, truncation: true }));
    const values = Array.from(logits.data as ArrayLike<number>);
    const top = Math.max(...values);
    const exps = values.map((value) => Math.exp(value - top));
    return (exps[contradiction] ?? 0) / exps.reduce((sum, value) => sum + value, 0);
  };
}

/**
 * Scores each pair for contradiction, in the same order as `pairs`. Never throws. Offline, a failed import or
 * download, and a run past the timeout each return a reason string. The model loads on the first call, and
 * the caller runs AI.Nli through the command queue, so two loads never overlap.
 */
export async function scoreNliPairs(pairs: readonly { premise: string; hypothesis: string }[]): Promise<NliRun> {
  if (pairs.length === 0) return { ok: true, scores: [] };
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, reason: "Offline. The NLI model is not available. Deterministic analyzers only." };
  }
  const work = async (): Promise<NliRun> => {
    const scorer = nliScorer ?? (nliScorer = await loadNliScorer());
    const scores: number[] = [];
    for (const pair of pairs) scores.push(await scorer(pair.premise, pair.hypothesis));
    return { ok: true, scores };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<NliRun>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: "The NLI model timed out. Deterministic analyzers only." }), NLI_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work(), late]);
  } catch {
    // The message is fixed, so no internal error text reaches the log.
    return { ok: false, reason: "The NLI model could not be loaded or run. Deterministic analyzers only." };
  } finally {
    clearTimeout(timer);
  }
}
