process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const briefing = vi.hoisted(() => ({ items: [{ storyId: 's1', assumption: { id: 'a1' } }, { storyId: 's2', assumption: null }] }));
const loop = vi.hoisted(() => ({ nextStepFor: vi.fn(), addLoopAction: vi.fn() }));
vi.mock('../src/services/briefing', async (orig) => ({ ...(await orig<object>()), getBriefingItems: vi.fn(async () => ({ report: null, items: briefing.items })) }));
vi.mock('../src/services/actionLoop', async (orig) => ({ ...(await orig<object>()), nextStepFor: loop.nextStepFor, addLoopAction: loop.addLoopAction }));

import { executeTool, FUNCTION_DECLARATIONS, SessionRefs } from '../src/services/bidi';
import { isChangingTool } from '../src/ai/toolGuard';

const step = { key: 'k1', title: 'Ask two installers about the charge', whyNow: 'Four outlets report it.', firstStep: 'Email two installers today.', expectedOutcome: 'Know if your margin survives.', priority: 'high', dueInDays: 5 };

describe('voice agent: suggest and add a next step', () => {
  let refs: SessionRefs;
  beforeEach(() => {
    loop.nextStepFor.mockReset();
    loop.addLoopAction.mockReset();
    refs = new SessionRefs();
    refs.register({ storyId: 's1', developmentId: 'd1', title: 'Net metering charge' });
    refs.register({ storyId: 's2', developmentId: 'd2', title: 'Unrelated story' });
  });

  it('is offered to the model, and adding is a tool that needs the user\'s own words', () => {
    const names = FUNCTION_DECLARATIONS.map((d) => d.name);
    expect(names).toContain('suggest_next_step');
    expect(names).toContain('add_next_step');
    expect(isChangingTool('add_next_step')).toBe(true);
    expect(isChangingTool('suggest_next_step')).toBe(false);
  });

  it('suggests the step for the assumption the story challenges, and adds nothing yet', async () => {
    loop.nextStepFor.mockResolvedValue({ suggestion: step });
    const r = (await executeTool('u1', refs, 'suggest_next_step', { story_ref: 1 })) as { ok: boolean; nextStep: { title: string } };
    expect(r.ok).toBe(true);
    expect(r.nextStep.title).toBe(step.title);
    expect(loop.nextStepFor).toHaveBeenCalledWith('u1', 'a1');
    expect(loop.addLoopAction).not.toHaveBeenCalled();
  });

  it('adds the step it just suggested, by its key, only when the user was heard asking for it', async () => {
    loop.nextStepFor.mockResolvedValue({ suggestion: step });
    loop.addLoopAction.mockResolvedValue({ title: step.title, status: 'accepted', reviewAt: '2026-11-30T00:00:00.000Z' });
    refs.heard = () => 'yes please add that to my next steps';
    const r = (await executeTool('u1', refs, 'add_next_step', { story_ref: 1, user_said: 'yes please add that' })) as { ok: boolean; added: { title: string } };
    expect(r.ok).toBe(true);
    expect(r.added.title).toBe(step.title);
    expect(loop.addLoopAction).toHaveBeenCalledWith('u1', { assumptionId: 'a1', key: 'k1' });
  });

  it('refuses to add when the quoted words were never said', async () => {
    loop.nextStepFor.mockResolvedValue({ suggestion: step });
    refs.heard = () => 'what is the weather today';
    const r = (await executeTool('u1', refs, 'add_next_step', { story_ref: 1, user_said: 'yes please add that' })) as { ok: boolean };
    expect(r.ok).toBe(false);
    expect(loop.addLoopAction).not.toHaveBeenCalled();
  });

  it('says so when the story tests no assumption, when the step is already listed, or when the evidence is too thin', async () => {
    expect(await executeTool('u1', refs, 'suggest_next_step', { story_ref: 2 })).toMatchObject({ ok: false });
    loop.nextStepFor.mockResolvedValueOnce({ onList: 'Ask two installers' });
    expect(await executeTool('u1', refs, 'suggest_next_step', { story_ref: 1 })).toMatchObject({ note: expect.stringContaining('Already on their list') });
    loop.nextStepFor.mockResolvedValueOnce({ suggestion: null });
    expect(await executeTool('u1', refs, 'suggest_next_step', { story_ref: 1 })).toMatchObject({ ok: false, note: expect.stringContaining('too thin') });
    expect(loop.addLoopAction).not.toHaveBeenCalled();
  });
});
