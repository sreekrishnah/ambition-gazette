import { describe, expect, it } from 'vitest';
import { batchSlot } from '../src/services/schedule';

describe('commitment maintenance timing', () => {
  it('uses a stable UTC instant for a user-selected review time', () => {
    const local = new Date('2026-11-22T09:30:00+05:30');
    expect(local.toISOString()).toBe('2026-11-22T04:00:00.000Z');
  });
  it('does not share the daily briefing slot with review scheduling', () => {
    expect(batchSlot(new Date('2026-11-22T04:00:00Z')).toISOString()).toBe('2026-11-22T00:30:00.000Z');
  });
});
