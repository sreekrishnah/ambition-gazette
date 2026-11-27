import { describe, expect, it } from 'vitest';
import { canTransition, isTerminal, normalizeAction } from '../src/domain/commitmentLifecycle';

describe('commitment lifecycle invariants', () => {
  it('only allows forward, user-visible lifecycle transitions', () => {
    expect(canTransition('proposed', 'accepted')).toBe(true);
    expect(canTransition('accepted', 'scheduled')).toBe(true);
    expect(canTransition('in_progress', 'completed')).toBe(true);
    expect(canTransition('completed', 'in_progress')).toBe(false);
    expect(canTransition('proposed', 'completed')).toBe(false);
    expect(canTransition('blocked', 'completed')).toBe(false);
  });
  it('recognizes terminal states', () => {
    expect(isTerminal('completed')).toBe(true);
    expect(isTerminal('dismissed')).toBe(true);
    expect(isTerminal('blocked')).toBe(false);
  });
  it('normalizes substantially equivalent actions for duplicate prevention', () => {
    expect(normalizeAction(' Contact two suppliers! ')).toBe('contact two suppliers');
    expect(normalizeAction('contact   two---suppliers')).toBe('contact two suppliers');
  });
});
