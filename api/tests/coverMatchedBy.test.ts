process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { describe, expect, it } from 'vitest';
import { coverMatchedBy } from '../src/services/realityGraph';

describe('linked vs candidate COVERS edges', () => {
  it.each([
    ['embedding', 'similarity'],
    ['llm', 'model'],
    ['embedding+llm', 'model'],
    [null, undefined],
    ['curated', undefined],
  ])('%s -> %s', (source, want) => expect(coverMatchedBy(source)).toBe(want));
});
