import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, humanizeTimestamps } from '../../app/src/lib/format';

describe('timestamp formatting', () => {
  it.each([
    ['2026-11-26T03:15:00+00:00', /^26 Nov 2026, \d{1,2}:\d{2} [ap]m$/i],
    ['2026-11-26T03:15:00Z', /^26 Nov 2026, \d{1,2}:\d{2} [ap]m$/i],
  ])('formatDateTime(%s) is readable', (iso, expected) => {
    expect(formatDateTime(iso)).toMatch(expected);
  });

  it('returns null for missing or invalid input', () => {
    expect(formatDate(null)).toBeNull();
    expect(formatDateTime('not a date')).toBeNull();
  });

  it('rewrites ISO timestamps and plain dates inside free text', () => {
    expect(humanizeTimestamps('2026-11-26 • Verified')).toBe('26 Nov 2026 • Verified');
    expect(humanizeTimestamps('2026-11-26T03:15:00+00:00')).not.toMatch(/T\d{2}:/);
    expect(humanizeTimestamps('Horizon: 2 years')).toBe('Horizon: 2 years');
  });
});
