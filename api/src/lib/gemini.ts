import { AsyncLocalStorage } from 'async_hooks';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { z, ZodType } from 'zod';
import { EMBEDDING_DIMENSIONS, env } from '../config/env';
import { errors } from './errors';
import { createLogger } from './logger';

const log = createLogger('gemini');

export const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

export const MODELS = {
  text: env.GEMINI_TEXT_MODEL,
  live: env.GEMINI_LIVE_MODEL,
  embedding: env.GEMINI_EMBEDDING_MODEL,
} as const;

const MAX_ATTEMPTS = 4;
const PATIENT_ATTEMPTS = 10;
const MAX_PATIENT_WAIT_MS = 120_000;
const NON_PATIENT_MAX_WAIT_MS = 5_000;
// A model told to wait longer than this has used its daily quota. Waiting would only hold a run open for hours before it fails anyway.
const QUOTA_GIVE_UP_WAIT_MS = 10 * 60_000;
const DEFAULT_429_COOLDOWN_MS = 30_000;
const DEFAULT_503_COOLDOWN_MS = 12_000;
const BATCH_SIZE = 50;

// Shared per-model cooldowns so concurrent workers immediately route around rate-limited (429) or overloaded (503) models.
const modelCooldownUntil = new Map<string, number>();

export function clearModelCooldowns(): void {
  modelCooldownUntil.clear();
}

function errorStatus(err: unknown): number | undefined {
  return (err as { status?: number } | null)?.status;
}

function isRetryable(err: unknown): boolean {
  const status = errorStatus(err);
  return status === 429 || (typeof status === 'number' && status >= 500);
}

// Background work (the refresh pipeline and briefing rebuilds) may wait out a rate limit; a live voice reply may not.
const patience = new AsyncLocalStorage<boolean>();

/** Runs work whose model calls wait for rate limits to clear instead of giving up after a few seconds. */
export function runPatiently<T>(work: () => Promise<T>): Promise<T> {
  return patience.run(true, work);
}

// Gemini states how long to wait ("Please retry in 54.8s" or retryDelay "54s").
export function suggestedDelayMs(err: unknown): number | null {
  const text = err instanceof Error ? err.message : String(err);
  const match = text.match(/retry in ([\d.]+)s/i) ?? text.match(/"retryDelay":\s*"(\d+)s"/);
  return match ? Math.ceil(Number(match[1]) * 1000) + 500 : null;
}

/** The models to try for one call: the main one first, then each fallback once, without repeats. */
export function modelChain(primary: string, fallbacks: string): string[] {
  return [...new Set([primary, ...fallbacks.split(',').map((m) => m.trim()).filter(Boolean)])];
}

/** Attempt 1 uses the main model; each retry moves to the next model, wrapping around. */
export const modelForAttempt = (chain: string[], attempt: number): string => chain[(attempt - 1) % chain.length];

function pickAvailableModel(chain: string[]): { model: string; waitMs: number } {
  const now = Date.now();
  for (const model of chain) {
    if ((modelCooldownUntil.get(model) ?? 0) <= now) {
      return { model, waitMs: 0 };
    }
  }
  let bestModel = chain[0];
  let earliest = modelCooldownUntil.get(bestModel) ?? now;
  for (const model of chain.slice(1)) {
    const readyAt = modelCooldownUntil.get(model) ?? now;
    if (readyAt < earliest) {
      earliest = readyAt;
      bestModel = model;
    }
  }
  return { model: bestModel, waitMs: Math.max(0, earliest - now) };
}

function noteModelFailure(model: string, err: unknown): void {
  const status = errorStatus(err);
  if (status === 429) {
    // Not capped: a daily-quota 429 says "retry in 15h", and the waiting loop needs to see that to give up.
    modelCooldownUntil.set(model, Date.now() + (suggestedDelayMs(err) ?? DEFAULT_429_COOLDOWN_MS));
  } else if (typeof status === 'number' && status >= 500) {
    modelCooldownUntil.set(model, Date.now() + DEFAULT_503_COOLDOWN_MS);
  }
}

async function withRetry<T>(operation: string, chain: string[], fn: (model: string, attempt: number) => Promise<T>): Promise<T> {
  const patient = patience.getStore() === true;
  const attempts = patient ? Math.max(PATIENT_ATTEMPTS, chain.length * 3) : Math.max(MAX_ATTEMPTS, chain.length + 1);
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const { model, waitMs } = pickAvailableModel(chain);
    if (waitMs > QUOTA_GIVE_UP_WAIT_MS) {
      throw errors.model(`${operation}: every configured model is out of quota for about ${Math.ceil(waitMs / 60_000)} minutes`);
    }
    if (waitMs > 0) {
      if (!patient && waitMs > NON_PATIENT_MAX_WAIT_MS) {
        if (lastError) break;
        throw errors.model(`${operation}: all configured models are temporarily rate-limited; retry in ${Math.ceil(waitMs / 1000)}s`);
      }
      const cappedWait = Math.min(MAX_PATIENT_WAIT_MS, waitMs);
      log.warn('waiting for model cooldown', { operation, model, attempt, delayMs: cappedWait });
      await new Promise((resolve) => setTimeout(resolve, cappedWait));
    }

    try {
      const result = await fn(model, attempt);
      modelCooldownUntil.delete(model);
      return result;
    } catch (err) {
      lastError = err;
      noteModelFailure(model, err);
      if (!isRetryable(err) || attempt === attempts) break;

      const next = pickAvailableModel(chain);
      // Switch immediately to an un-cooled fallback model; otherwise let the next loop wait on the earliest cooldown.
      if (next.waitMs === 0) {
        const switchDelayMs = 150;
        log.warn('gemini call failed, switching model', { operation, failedModel: model, nextModel: next.model, attempt, delayMs: switchDelayMs });
        await new Promise((resolve) => setTimeout(resolve, switchDelayMs));
      } else {
        log.warn('gemini call failed, retrying after cooldown', { operation, failedModel: model, nextModel: next.model, attempt, delayMs: next.waitMs });
      }
    }
  }
  throw lastError;
}

/**
 * A misspelled model name otherwise surfaces only when a call ends (summary) or a briefing is built.
 * This logs it at startup. It never blocks startup, since the key may be valid and the lookup flaky.
 */
export async function checkConfiguredModels(): Promise<void> {
  for (const [role, model] of Object.entries(MODELS)) {
    try {
      await ai.models.get({ model });
    } catch (err) {
      const status = errorStatus(err);
      if (status === 404) log.error('configured model does not exist', { role, model });
      else log.warn('could not verify configured model', { role, model, err });
    }
  }
}

// Truncated embeddings are not unit length, and cosine search expects normalised vectors.
function normalize(values: number[]): number[] {
  const norm = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0));
  if (norm === 0) throw new Error('embedding has zero norm');
  return values.map((v) => v / norm);
}

export type EmbeddingKind = 'query' | 'document';

// Measured on this model: query-vs-document separates related from unrelated text far better than
// symmetric similarity (related >= 0.62, unrelated <= 0.51). Stories and developments are documents;
// ambitions, memory topics and user searches are queries.
const TASK_TYPES: Record<EmbeddingKind, string> = {
  query: 'RETRIEVAL_QUERY',
  document: 'RETRIEVAL_DOCUMENT',
};

/**
 * Embeds texts with the configured Gemini embedding model at EMBEDDING_DIMENSIONS.
 * Throws EMBEDDING_UNAVAILABLE on any failure. Never returns a placeholder vector.
 */
export async function embedTexts(texts: string[], kind: EmbeddingKind): Promise<number[][]> {
  if (texts.length === 0) return [];
  const cleaned = texts.map((t) => t.trim());
  if (cleaned.some((t) => t.length === 0)) throw errors.embedding('cannot embed empty text');

  const vectors: number[][] = [];
  try {
    for (let i = 0; i < cleaned.length; i += BATCH_SIZE) {
      const batch = cleaned.slice(i, i + BATCH_SIZE);
      const response = await withRetry('embedContent', [MODELS.embedding], (model) =>
        ai.models.embedContent({
          model,
          contents: batch,
          config: { outputDimensionality: EMBEDDING_DIMENSIONS, taskType: TASK_TYPES[kind] },
        }),
      );
      const embeddings = response.embeddings ?? [];
      if (embeddings.length !== batch.length) {
        throw new Error(`expected ${batch.length} embeddings, received ${embeddings.length}`);
      }
      for (const item of embeddings) {
        const values = item.values;
        if (!values || values.length !== EMBEDDING_DIMENSIONS) {
          throw new Error(`expected ${EMBEDDING_DIMENSIONS} dimensions, received ${values?.length ?? 0}`);
        }
        vectors.push(normalize(values));
      }
    }
  } catch (err) {
    log.error('embedding failed', { model: MODELS.embedding, count: cleaned.length, err });
    throw errors.embedding(err instanceof Error ? err.message : String(err));
  }
  return vectors;
}

export async function embedText(text: string, kind: EmbeddingKind): Promise<number[]> {
  const [vector] = await embedTexts([text], kind);
  return vector;
}

interface StructuredOptions {
  temperature?: number;
  // Hard cap on tokens generated by one call.
  maxOutputTokens?: number;
  model?: string;
}

function buildGenerateConfig(model: string, jsonSchema: Record<string, unknown>, options: StructuredOptions) {
  const isGemini4 = model.startsWith('gemini-4-');
  const isGemini3Or4 = isGemini4 || model.startsWith('gemini-3.');
  const isLite = model.includes('flash-lite');

  return {
    // Gemini 4 recommends omitting temperature; earlier generations use low temperature for structured JSON.
    ...(isGemini4 ? {} : { temperature: options.temperature ?? 0.2 }),
    // Thinking tokens count against maxOutputTokens on thinking-capable models, so keep enough headroom to avoid mid-JSON truncation.
    maxOutputTokens: isGemini3Or4 && !isLite ? Math.max(options.maxOutputTokens ?? 4096, 4096) : (options.maxOutputTokens ?? 4096),
    ...(isGemini3Or4
      ? {
          thinkingConfig: {
            thinkingLevel: isLite ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
          },
        }
      : {}),
    responseMimeType: 'application/json',
    responseJsonSchema: jsonSchema,
    httpOptions: { timeout: 60_000 },
  };
}

/**
 * Generates JSON constrained by the zod schema and validates it. Raw model output is never trusted:
 * a response that fails validation is retried once, then surfaced as MODEL_UNAVAILABLE.
 */
export async function generateStructured<S extends ZodType>(
  task: string,
  prompt: string,
  schema: S,
  options: StructuredOptions = {},
): Promise<z.infer<S>> {
  const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(schema) as Record<string, unknown>;
  let lastProblem = '';
  // A caller that names a model gets exactly that model; the default text model may fall back when rate-limited or overloaded.
  const chain = options.model ? [options.model] : modelChain(MODELS.text, env.GEMINI_TEXT_FALLBACK_MODELS);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await withRetry(task, chain, (model) =>
        ai.models.generateContent({
          model,
          contents: attempt === 1 ? prompt : `${prompt}\n\nYour previous answer was invalid (${lastProblem}). Return valid JSON only.`,
          config: buildGenerateConfig(model, jsonSchema, options),
        }),
      );
      const text = response.text;
      if (!text) throw new Error('empty response');
      const parsed = schema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
      lastProblem = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      log.warn('model output failed validation', { task, attempt, problem: lastProblem });
    } catch (err) {
      lastProblem = err instanceof Error ? err.message : String(err);
      log.warn('structured generation failed', { task, attempt, err });
      if (isRetryable(err) || attempt === 2) {
        if (attempt === 2 || !(err instanceof SyntaxError)) throw errors.model(`${task}: ${lastProblem}`);
      }
    }
  }
  throw errors.model(`${task}: ${lastProblem}`);
}
