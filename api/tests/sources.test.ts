import { describe, expect, it } from 'vitest';
import { independentSourceCount } from '../src/domain/sources';

const s = (publisher: string | null, title: string | null) => ({ publisher, title });

describe('independentSourceCount', () => {
  it('counts a wire story reprinted by many outlets once', () => {
    const wire = 'Govt ends rooftop solar subsidy from January 2027, says power ministry';
    expect(independentSourceCount([s('a.com', wire), s('b.com', `${wire} - B News`), s('c.com', wire.toUpperCase())])).toBe(1);
  });
  it('counts different stories from different publishers separately', () => {
    expect(
      independentSourceCount([
        s('a.com', 'Govt ends rooftop solar subsidy from January 2027'),
        s('b.com', 'Installers warn of job losses as subsidy scheme closes early'),
      ]),
    ).toBe(2);
  });
  it('counts one publisher once and ignores sources without a publisher', () => {
    expect(independentSourceCount([s('a.com', 'First story about prices'), s('A.com', 'A different story entirely'), s(null, 'Orphan headline here')])).toBe(1);
  });
  it('does not merge short headlines on a few shared words', () => {
    expect(independentSourceCount([s('a.com', 'Solar subsidy ends'), s('b.com', 'Solar subsidy extended')])).toBe(2);
  });
  it('is zero with no sources', () => {
    expect(independentSourceCount([])).toBe(0);
  });
});
