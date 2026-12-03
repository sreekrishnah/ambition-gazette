import { describe, expect, it } from 'vitest';
import { cosine, repeatsByTokens, repeatsByVectors, tokenOverlap } from '../scripts/eval-loop-outcomes';

describe('repeat-rate definition (eval:outcomes)', () => {
  it('cosine of fixed vectors', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 0])).toBe(0);
  });

  it('a suggestion is a repeat at cosine >= 0.85 and not below', () => {
    const f = [1, 0];
    expect(repeatsByVectors([0.9, Math.sqrt(1 - 0.81)], f)).toBe(true); // cos 0.90
    expect(repeatsByVectors([0.8, 0.6], f)).toBe(false); // cos 0.80
  });

  it('falls back to word overlap', () => {
    expect(tokenOverlap('Ask two installers about pricing', 'Ask two installers about pricing')).toBe(1);
    expect(repeatsByTokens('Ask two installers about pricing now', 'Ask two installers about pricing')).toBe(true);
    expect(repeatsByTokens('Recompute margins for the largest contract', 'Ask two installers about pricing')).toBe(false);
  });
});
