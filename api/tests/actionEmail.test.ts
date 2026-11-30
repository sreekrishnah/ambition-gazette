process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { describe, expect, it } from 'vitest';
import { makeMailToken, readMailToken, renderActionEmail, renderFollowUpEmail } from '../src/services/emailAlerts';
import type { Suggestion } from '../src/services/actionLoop';

const s: Suggestion = { key: 'abc123', assumptionId: 'as1', ambitionId: 'am1', title: 'Ask <b>two</b> installers', whyNow: 'Four outlets report a proposed charge.', firstStep: 'Email two installers today.', expectedOutcome: 'x', priority: 'high', dueInDays: 5, developmentId: null };

describe('action emails', () => {
  it('the act token round-trips and a tampered one is rejected', () => {
    const t = makeMailToken('u1', 'act', 'abc123');
    expect(readMailToken(t)).toMatchObject({ u: 'u1', a: 'act', i: 'abc123' });
    expect(readMailToken(t.slice(0, -2) + 'xx')).toBeNull();
  });
  it('renders the suggestion with an add-it link, and escapes model text', () => {
    const m = renderActionEmail('u1', 'Asha', [s], new Map([['as1', 'Net metering continues']]));
    expect(m.subject).toContain('needs a decision');
    expect(m.html).toContain('Add this to my next steps');
    expect(m.html).toContain('Ask &lt;b&gt;two&lt;/b&gt; installers');
    expect(m.html).not.toContain('<b>two</b>');
    expect(m.text).toMatch(/\/api\/mail\/.+/);
  });
  it('the follow-up digest lists open actions and links to the next-steps page', () => {
    const m = renderFollowUpEmail('u1', null, [{ title: 'Call the supplier', status: 'in_progress', dueAt: '2026-11-30T00:00:00Z' }, { title: 'B', status: 'blocked', dueAt: null }]);
    expect(m.subject).toBe('2 actions to follow up today');
    expect(m.html).toContain('in progress, due 2026-11-30');
    expect(m.html).toContain('/actions');
  });
});
