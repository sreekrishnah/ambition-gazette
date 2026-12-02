import { describe, expect, it } from 'vitest';
import { CHANGING_TOOLS, heardRequest, isChangingTool } from '../src/ai/toolGuard';

// bidi.ts runs: isChangingTool(name) && !heardRequest(recentSpeech, args.user_said) -> refused.
const refused = (tool: string, heard: string, userSaid: string | undefined) => isChangingTool(tool) && !heardRequest(heard, userSaid);

describe('the voice agent cannot change the user\'s data on its own', () => {
  const heard = 'what changed today';

  it.each([
    ['record_commitment_response', 'mark it done'],
    ['reassess_commitment', 'close that action'],
    ['track_event', 'track the solar tariff story'],
    ['add_next_step', 'add a next step to email Dana'],
    ['reschedule_commitment', 'push it to Friday'],
  ])('refuses %s when the user only said "what changed today" and the model invents "%s"', (tool, invented) => {
    expect(refused(tool, heard, invented)).toBe(true);
  });

  it.each(['mark it done', 'email Dana', 'approve it'])('refuses the phrase "%s" when it was not said', (phrase) => {
    for (const tool of CHANGING_TOOLS) expect(refused(tool, heard, phrase)).toBe(true);
  });

  it('refuses when the model gives no quote at all', () => {
    for (const tool of CHANGING_TOOLS) expect(refused(tool, 'yes mark it done', undefined)).toBe(true);
  });

  it('allows the same call when the user really said it', () => {
    expect(refused('record_commitment_response', 'ok mark it done please', 'mark it done')).toBe(false);
    expect(refused('track_event', 'yes track this one', 'track this one')).toBe(false);
  });

  // KNOWN HOLE (toolGuard.ts not changed): the guard checks the quote was SAID, not that it is a command. A model that quotes the
  // user's question back ("what changed") passes. it.fails goes red the day the guard is fixed, so remove .fails then.
  it.fails('refuses a quote that was said but is a question, not an instruction', () => {
    expect(refused('record_commitment_response', heard, 'what changed')).toBe(true);
  });

  it('does not treat read-only tools as changing', () => {
    expect(refused('get_latest_developments', heard, undefined)).toBe(false);
  });
});
