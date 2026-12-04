// Gives the two fictional demo accounts a realistic set of actions in every status (proposed, scheduled, in progress, blocked, completed with outcomes, dismissed).
// It goes through the public API, so the Relate Action nodes, update history, blocker pattern and execution profile are all written by the app itself.
// Usage: API_URL=http://localhost:5000/api DEMO_PASSWORD=... npm run seed:demo-actions   (safe to re-run; actions that already exist are skipped)
const BASE = process.env.API_URL || 'http://localhost:5000/api';
const PASSWORD = process.env.DEMO_PASSWORD || 'Gazette-Demo-2026';
async function call(path, token, opts = {}) {
  const r = await fetch(BASE + path, { ...opts, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  const j = await r.json();
  if (!j.success) throw new Error(`${path}: ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}
const post = (p, t, b) => call(p, t, { method: 'POST', body: JSON.stringify(b) });
const days = (n) => new Date(Date.now() + n * 86400000).toISOString();
const BLOCKER = 'Waiting for a reply from people outside my control';

// ambition/assumption/development are looked up by wording so the script follows whatever ids the live store has.
const PLANS = {
  'mery.george@ambitiongazette.demo': {
    ambitions: { launch: 'Launch a rooftop solar', seed: 'Raise a seed round' },
    assumptions: { subsidy: 'PM Surya Ghar subsidies', netmeter: 'Net metering rules', duty: 'Import duty on solar modules' },
    developments: { tariffs: 'US proposes new tariffs', jefferies: 'global trade barriers challenge', suryaghar: 'Lucknow leads, Varanasi follows', share: 'Share the solar panel', odisha: 'Odisha achieves' },
    actions: [
      { key: 'quotes', amb: 'launch', assm: 'duty', dev: 'tariffs', priority: 'high', title: 'Get fixed-price module quotes from two suppliers before any duty change', outcome: 'Two written quotes valid for 60 days', why: 'New US tariffs on India raise the odds that module import costs move.',
        steps: [{ kind: 'accepted' }, { kind: 'progress', note: 'Asked three suppliers for quotes.' }, { kind: 'completed', note: 'Got two written quotes, 60-day validity, both within 4% of each other.', expectation: 'partly', evidence: { label: 'Quote sheet', note: 'Two supplier quotes saved in the shared drive.' } }] },
      { key: 'pricing', amb: 'launch', assm: 'duty', priority: 'medium', title: 'Rebuild the commercial price sheet at today\'s module cost', outcome: 'Price sheet that holds for the next quarter', why: 'Customer quotes were built before the latest duty news.',
        steps: [{ kind: 'accepted' }, { kind: 'scheduled', reviewAt: days(1) }, { kind: 'progress' }, { kind: 'completed', note: 'New price sheet sent to the first three leads.', expectation: 'met' }] },
      { key: 'supply', amb: 'launch', assm: 'duty', dev: 'jefferies', priority: 'high', title: 'Sign a 12-month module supply agreement with a price cap', outcome: 'Fixed module price for the first 40 installations', why: 'Trade barriers are a risk to the duty assumption.',
        steps: [{ kind: 'accepted' }, { kind: 'progress', note: 'Sent draft terms to the preferred supplier.' }, { kind: 'blocked', blocker: BLOCKER, note: 'Supplier has not answered the draft in nine days.', nextStep: 'Call their sales head on Monday.', reviewAt: days(2) }] },
      { key: 'registry', amb: 'launch', assm: 'subsidy', dev: 'suryaghar', priority: 'medium', title: 'Register as an empanelled installer in two more districts', outcome: 'Eligible for subsidy-backed installs in three districts', why: 'The scheme keeps expanding district by district; being listed early wins leads.',
        steps: [{ kind: 'accepted' }, { kind: 'scheduled', reviewAt: days(5), note: 'Application window opens next week.' }] },
      { key: 'netfee', amb: 'launch', assm: 'netmeter', dev: 'share', priority: 'medium', title: 'Add a net-metering fee scenario to every customer proposal', outcome: 'Proposals that still pencil out if export credits shrink', why: 'Shared-solar coverage shows how quickly net-metering terms can change.', steps: [] },
      { key: 'deck', amb: 'seed', priority: 'low', title: 'Pitch investors on rooftop-as-a-service financing', outcome: 'Three investor calls booked', why: 'Seed round could fund a leasing model.',
        steps: [{ kind: 'accepted' }, { kind: 'dismissed', note: 'Not now: the first ten installs matter more than a financing model.', resolutionReason: 'Not the right order: prove installs before financing.' }] },
      { key: 'warranty', amb: 'launch', assm: 'subsidy', priority: 'medium', title: 'Collect installation photos and sign-offs from the first five customers', outcome: 'Five case studies for the subsidy-backed pitch', why: 'Proof of delivered installs strengthens the subsidy pitch.',
        steps: [{ kind: 'accepted' }, { kind: 'progress' }, { kind: 'blocked', blocker: BLOCKER, note: 'Two customers have not replied to the sign-off request.', reviewAt: days(3) }, { kind: 'progress', note: 'Customers replied after a reminder.' }, { kind: 'completed', note: 'Four of five case studies collected.', expectation: 'not_met' }] },
    ],
  },
  'joe.bradski@ambitiongazette.demo': {
    ambitions: { pm: 'Land a product manager role', cert: 'Complete an AI and machine learning certification' },
    assumptions: { hiring: 'Hiring for AI product roles', bridge: 'Banking and fintech remain a bridge', ship: 'Employers accept non-engineers' },
    developments: { rolemix: 'AI reshaping role mix', hsbc: 'HSBC India job cuts', swiggy: 'Swiggy Instamart Layoffs', agents: 'AI agents set to reshape', sarvam: 'Sarvam AI developing' },
    actions: [
      { key: 'project', amb: 'pm', assm: 'ship', dev: 'agents', priority: 'high', title: 'Ship a small AI product project and publish a write-up', outcome: 'A live demo and a one-page case study to link in applications', why: 'Employers accept non-engineers who can show a shipped project.',
        steps: [{ kind: 'accepted' }, { kind: 'progress', note: 'Scoped a loan-document triage assistant.' }] },
      { key: 'module', amb: 'cert', priority: 'medium', title: 'Finish the supervised-learning module of the certification', outcome: 'Module quiz passed above 80%', why: 'The certification is the second leg of the plan.',
        steps: [{ kind: 'accepted' }, { kind: 'scheduled', reviewAt: days(1) }, { kind: 'progress' }, { kind: 'completed', note: 'Passed with 86%.', expectation: 'met' }] },
      { key: 'chats', amb: 'pm', assm: 'hiring', dev: 'rolemix', priority: 'medium', title: 'Hold informational chats with three PMs at Indian AI startups', outcome: 'Three chats, one referral', why: 'Experts say roles are being re-mixed, not frozen; referrals beat cold applications.',
        steps: [{ kind: 'accepted' }, { kind: 'progress' }, { kind: 'completed', note: 'Two chats held, one referral offered.', expectation: 'partly', evidence: { label: 'Chat notes', note: 'Notes from both calls.' } }] },
      { key: 'mapping', amb: 'pm', assm: 'bridge', dev: 'hsbc', priority: 'high', title: 'Map my banking-risk work to the requirements in ten AI PM job posts', outcome: 'A one-page skills bridge for applications', why: 'Bank layoffs make the bridge-sector assumption worth re-testing.',
        steps: [{ kind: 'accepted' }, { kind: 'progress' }, { kind: 'blocked', blocker: BLOCKER, note: 'Waiting for a mentor to share two job descriptions.', nextStep: 'Ask a second contact.', reviewAt: days(2) }] },
      { key: 'apply', amb: 'pm', assm: 'hiring', priority: 'high', title: 'Apply to five AI PM roles this fortnight', outcome: 'Five tailored applications sent', why: 'Hiring for AI product roles is the assumption the whole plan rests on.',
        steps: [{ kind: 'accepted' }, { kind: 'scheduled', reviewAt: days(4), note: 'Block Saturday mornings.' }] },
      { key: 'community', amb: 'pm', dev: 'sarvam', priority: 'low', title: 'Join one fintech-AI product community and introduce my project', outcome: 'First thread posted', why: 'Local AI model builders are hiring product people.', steps: [] },
      { key: 'bootcamp', amb: 'cert', priority: 'low', title: 'Enrol in a paid prompt-engineering bootcamp', outcome: 'Certificate in four weeks', why: 'Looked like a quick credential.',
        steps: [{ kind: 'accepted' }, { kind: 'dismissed', note: 'Overlaps with the certification already under way.', resolutionReason: 'Duplicates the certification; not worth the fee.' }] },
      { key: 'shadow', amb: 'pm', assm: 'ship', priority: 'medium', title: 'Offer a free two-week shadow project to three early-stage founders', outcome: 'One founder agrees', why: 'A real project beats a certificate.',
        steps: [{ kind: 'accepted' }, { kind: 'progress' }, { kind: 'blocked', blocker: BLOCKER, note: 'Founders have not replied to the first email.', reviewAt: days(3) }, { kind: 'progress', note: 'Sent a second, shorter email.' }, { kind: 'completed', note: 'No founder agreed; one asked me to follow up in January.', expectation: 'not_met' }] },
    ],
  },
};

(async () => {
  for (const [email, plan] of Object.entries(PLANS)) {
    const login = await post('/auth/login', null, { email, password: PASSWORD });
    const t = login.token;
    const ambs = (await call('/ambition', t)).ambitions;
    const pick = (list, frag, field = 'title') => list.find((x) => (x[field] || '').includes(frag));
    const ambId = (k) => pick(ambs, plan.ambitions[k]).id;
    const assm = {};
    for (const a of ambs) for (const s of (await call(`/ambition/${a.id}/assumptions`, t)).assumptions) assm[s.statement] = s.id;
    const assmId = (k) => { const e = Object.entries(assm).find(([s]) => s.includes(plan.assumptions[k])); return e && e[1]; };
    const devs = (await call('/graph/my-developments', t)).developments;
    const devId = (k) => { const d = devs.find((x) => x.label.includes(plan.developments[k])); return d && d.id.replace(/^dev_/, ''); };
    const existing = (await call('/commitments', t)).commitments || [];
    console.log('==', email, 'existing', existing.length);
    for (const a of plan.actions) {
      if (existing.some((c) => c.title === a.title)) { console.log('  skip', a.key); continue; }
      const created = await post('/commitments', t, {
        ambitionId: ambId(a.amb), assumptionId: a.assm ? assmId(a.assm) : undefined, developmentId: a.dev ? devId(a.dev) : undefined,
        title: a.title, expectedOutcome: a.outcome, rationale: a.why, priority: a.priority, idempotencyKey: `demo-seed-${email.split('@')[0]}-${a.key}`,
      });
      let cur = created.commitment;
      for (const s of a.steps) {
        const { kind, ...rest } = s;
        cur = (await post(`/commitments/${cur.id}/updates`, t, { kind, ...rest, expectedVersion: cur.version })).commitment;
      }
      console.log('  ', a.key.padEnd(10), cur.status);
    }
    const prof = (await call('/commitments/profile', t)).profile;
    console.log('  profile totals', JSON.stringify(prof.totals), 'observations', prof.observations.length);
  }
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
