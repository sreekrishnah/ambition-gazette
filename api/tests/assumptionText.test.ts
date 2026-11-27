import { describe, expect, it } from 'vitest';
import { aboutThePerson } from '../src/domain/assumptionText';

describe('aboutThePerson', () => {
  it.each([
    'I will find open roles for AI engineers in India.',
    'I will successfully graduate as a final-year student.',
    'My skills will stay in demand.',
    'I can outperform other candidates.',
  ])('rejects a statement about the person: %s', (s) => expect(aboutThePerson(s)).toBe(true));

  it.each([
    'Companies in India keep hiring junior AI engineers.',
    'Foreign employers keep hiring remote engineers based in India.',
    'Rooftop solar subsidies continue through 2027.',
    'My landlord cannot raise rent above the legal cap.',
  ])('keeps a condition in the world: %s', (s) => expect(aboutThePerson(s)).toBe(false));
});
