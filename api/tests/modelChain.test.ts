import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ai, clearModelCooldowns, generateStructured, modelChain, modelForAttempt, runPatiently } from '../src/lib/gemini';

describe('modelChain', () => {
  it('puts the main model first and drops repeats and blanks', () => {
    expect(modelChain('a', 'b, a ,, c')).toEqual(['a', 'b', 'c']);
  });
  it('is just the main model when there are no fallbacks', () => {
    expect(modelChain('a', '')).toEqual(['a']);
  });
});

describe('modelForAttempt', () => {
  it('uses the main model first, then each fallback, then wraps around', () => {
    const chain = ['a', 'b', 'c'];
    expect([1, 2, 3, 4, 5].map((n) => modelForAttempt(chain, n))).toEqual(['a', 'b', 'c', 'a', 'b']);
  });
});

describe('generateStructured fallback and cooldowns', () => {
  beforeEach(() => {
    clearModelCooldowns();
    vi.restoreAllMocks();
  });

  it('switches immediately to the fallback model on 429 and skips the cooled model on the next call', async () => {
    const seenModels: string[] = [];
    const seenConfigs: Array<Record<string, unknown>> = [];
    const spy = vi.spyOn(ai.models, 'generateContent').mockImplementation((async (req: { model: string; config?: Record<string, unknown> }) => {
      seenModels.push(req.model);
      seenConfigs.push(req.config ?? {});
      if (req.model === 'gemini-3.5-flash-lite') {
        const err = new Error('Please retry in 50s.') as Error & { status?: number };
        err.status = 429;
        throw err;
      }
      return { text: JSON.stringify({ ok: true }) };
    }) as never);

    const schema = z.object({ ok: z.boolean() });
    const first = await generateStructured('testTask', 'hi', schema, { maxOutputTokens: 600 });
    const second = await generateStructured('testTask', 'hi again', schema, { maxOutputTokens: 600 });

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    // First call hits 3.5-flash-lite (429) -> switches immediately to 3.6-flash; second call goes straight to 3.6-flash.
    expect(seenModels).toEqual(['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.6-flash']);
    expect(seenConfigs[0].thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(seenConfigs[1].thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(seenConfigs[1].maxOutputTokens).toBe(4096);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('omits temperature on gemini-4-* models and waits out short cooldowns in runPatiently', async () => {
    const seenConfigs: Array<Record<string, unknown>> = [];
    let calls = 0;
    vi.spyOn(ai.models, 'generateContent').mockImplementation((async (req: { model: string; config?: Record<string, unknown> }) => {
      seenConfigs.push(req.config ?? {});
      calls += 1;
      if (calls === 1) {
        const err = new Error('Please retry in 0.05s.') as Error & { status?: number };
        err.status = 429;
        throw err;
      }
      return { text: JSON.stringify({ ok: true }) };
    }) as never);

    const schema = z.object({ ok: z.boolean() });
    const result = await runPatiently(() => generateStructured('testGemini4', 'hi', schema, { model: 'gemini-4-hydrogen', temperature: 0.1 }));

    expect(result).toEqual({ ok: true });
    expect(calls).toBe(2);
    expect(seenConfigs[0].temperature).toBeUndefined();
    expect(seenConfigs[0].thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
  });

  it('gives up at once, even when patient, when every model has used its daily quota', async () => {
    const spy = vi.spyOn(ai.models, 'generateContent').mockImplementation((async () => {
      const err = new Error('You exceeded your current quota. Please retry in 54354.9s.') as Error & { status?: number };
      err.status = 429;
      throw err;
    }) as never);

    const schema = z.object({ ok: z.boolean() });
    await expect(runPatiently(() => generateStructured('quotaTask', 'hi', schema))).rejects.toThrow(/out of quota/);
    // One call per configured model at most; it must not keep retrying a quota that is gone for the day.
    expect(spy.mock.calls.length).toBeLessThanOrEqual(modelChain('gemini-3.5-flash-lite', 'gemini-3.6-flash,gemini-3.5-flash,gemini-4-hydrogen').length);
  });
});
