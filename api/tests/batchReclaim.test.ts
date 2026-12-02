import { describe, expect, it } from 'vitest';
import { BATCH_STALE_MS, isReclaimable } from '../src/services/schedule';

const now = new Date('2026-11-24T02:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe('isReclaimable', () => {
  it('lets a failed run be retried', () => {
    expect(isReclaimable({ status: 'FAILED', started_at: ago(60_000) }, now)).toBe(true);
  });
  it('never reclaims a completed run', () => {
    expect(isReclaimable({ status: 'COMPLETED', started_at: ago(10 * BATCH_STALE_MS) }, now)).toBe(false);
  });
  it('leaves a recently started run alone', () => {
    expect(isReclaimable({ status: 'STARTED', started_at: ago(BATCH_STALE_MS - 60_000) }, now)).toBe(false);
  });
  it('takes over a run that started long ago and never finished', () => {
    expect(isReclaimable({ status: 'STARTED', started_at: ago(BATCH_STALE_MS + 60_000) }, now)).toBe(true);
  });
  it('does not guess about a started run with no start time', () => {
    expect(isReclaimable({ status: 'STARTED', started_at: null }, now)).toBe(false);
  });
});
