import init, { RelateDb } from './vendor/relate.js';

const NAME = /^[A-Za-z_]+$/;
const $ = (id) => document.getElementById(id);

const Q = {
  plans: `MATCH (f:Founder)-[:PURSUES]->(amb:Ambition) RETURN f.id AS id, amb.title AS title ORDER BY title`,
  range: `MATCH (:Development)-[t:TESTS]->(:Assumption) RETURN min(t.occurredAt) AS first, max(t.occurredAt) AS last`,
  factors: `MATCH (m:MarketFactor) RETURN m.id AS id, m.name AS name ORDER BY name`,
  verdicts: `MATCH (:Founder {id: $plan})-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(a:Assumption)
OPTIONAL MATCH (d:Development)-[t:TESTS]->(a) WHERE t.occurredAt <= $asof
WITH a,
     sum(CASE WHEN t.effect = 'challenges' THEN 1 ELSE 0 END) AS challenged,
     sum(CASE WHEN t.effect = 'supports' THEN 1 ELSE 0 END) AS supported
RETURN a.id AS id, a.statement AS statement, challenged, supported,
       CASE WHEN challenged = 0 AND supported = 0 THEN 'no evidence'
            WHEN challenged > supported THEN 'under pressure'
            WHEN supported > challenged THEN 'holding'
            ELSE 'unclear' END AS verdict
ORDER BY challenged DESC, statement`,
  evidence: `MATCH (d:Development)-[t:TESTS]->(:Assumption {id: $assumption})
WHERE t.occurredAt <= $asof
MATCH (d)-[:PART_OF]->(s:Story)
MATCH (d)-[:CITED_BY]->(src:Source)
RETURN t.occurredAt AS at, t.effect AS effect, t.confidence AS confidence, t.reason AS reason,
       s.title AS title, src.publisher AS publisher, src.url AS url
ORDER BY at DESC`,
  whatif: `MATCH p = (m:MarketFactor {id: $factor})-[:PROPAGATES_TO*0..2]->(t:MarketFactor)
WITH t, reduce(w = 1.0, r IN relationships(p) | w * r.weight) AS strength
WITH t, max(strength) AS strength
MATCH (a:Assumption)-[:COVERS]->(t)
MATCH (amb:Ambition)-[:DEPENDS_ON]->(a)
RETURN amb.title AS plan, a.statement AS statement, collect(t.name) AS via, max(strength) AS strength
ORDER BY strength DESC, plan`,
};

let db;
function run(query, params = null) {
  const out = JSON.parse(db.execute(query, params === null ? null : JSON.stringify(params)));
  if (out.error) throw new Error(out.error);
  return out.rows;
}

/** Rebuilds the exported graph in memory: one UNWIND per label and per relationship shape (names cannot be parameters). */
function load({ nodes, edges }) {
  const group = (items, key) => {
    const m = new Map();
    for (const it of items) (m.get(key(it)) ?? m.set(key(it), []).get(key(it))).push(it);
    return m;
  };
  for (const [label, items] of group(nodes, (n) => n.label)) {
    if (!NAME.test(label)) throw new Error(`bad label ${label}`);
    run(`UNWIND $rows AS r CREATE (n:${label}) SET n += r`, { rows: items.map((n) => n.props) });
  }
  for (const [shape, items] of group(edges, (e) => `${e.from}|${e.type}|${e.to}`)) {
    const [from, type, to] = shape.split('|');
    if (![from, type, to].every((s) => NAME.test(s))) throw new Error(`bad relationship ${shape}`);
    run(`UNWIND $rows AS r MATCH (a:${from} {id: r.a}), (b:${to} {id: r.b}) CREATE (a)-[x:${type}]->(b) SET x += r.props`, {
      rows: items.map((e) => ({ a: e.a, b: e.b, props: e.props })),
    });
  }
}

const cell = (text, cls) => {
  const td = document.createElement('td');
  td.textContent = text ?? '';
  if (cls) td.className = cls;
  return td;
};
const fill = (tbody, rows, build) => {
  tbody.replaceChildren(...rows.map(build));
  if (!rows.length) tbody.append(Object.assign(document.createElement('tr'), { innerHTML: '<td colspan="4" class="muted">Nothing found.</td>' }));
};
const day = (iso) => String(iso ?? '').slice(0, 10);
const pill = (text) => {
  const td = document.createElement('td');
  const span = document.createElement('span');
  span.className = `pill ${text === 'under pressure' ? 'under' : text === 'holding' ? 'holding' : 'unclear'}`;
  span.textContent = text;
  td.append(span);
  return td;
};

let selected = null;
const asof = () => `${$('asof').value}T23:59:59.999Z`;

function showEvidence() {
  if (!selected) return;
  $('evidence-hint').textContent = selected.statement;
  const rows = run(Q.evidence, { assumption: selected.id, asof: asof() });
  fill($('evidence'), rows, (r) => {
    const tr = document.createElement('tr');
    const story = document.createElement('td');
    const link = document.createElement('a');
    link.textContent = r.title;
    if (/^https?:\/\//.test(r.url)) { link.href = r.url; link.rel = 'noopener noreferrer'; }
    const reason = document.createElement('div');
    reason.className = 'muted';
    reason.textContent = `${r.publisher}. ${r.reason} (model confidence ${r.confidence})`;
    story.append(link, reason);
    tr.append(cell(day(r.at)), cell(r.effect), story);
    return tr;
  });
}

function showVerdicts() {
  const rows = run(Q.verdicts, { plan: $('plan').value, asof: asof() });
  if (!rows.some((r) => r.id === selected?.id)) selected = null;
  fill($('verdicts'), rows, (r) => {
    const tr = document.createElement('tr');
    tr.className = `pick${selected?.id === r.id ? ' sel' : ''}`;
    tr.tabIndex = 0;
    tr.append(cell(r.statement), cell(r.challenged), cell(r.supported), pill(r.verdict));
    const choose = () => { selected = { id: r.id, statement: r.statement }; showVerdicts(); };
    tr.addEventListener('click', choose);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
    return tr;
  });
  if (selected) showEvidence();
  else { $('evidence').replaceChildren(); $('evidence-hint').textContent = 'Select an assumption above.'; }
}

function showWhatIf() {
  fill($('whatif'), run(Q.whatif, { factor: $('factor').value }), (r) => {
    const tr = document.createElement('tr');
    tr.append(cell(r.plan), cell(r.statement), cell(r.via.join(', ')), cell(Number(r.strength).toFixed(2)));
    return tr;
  });
}

async function main() {
  await init();
  db = new RelateDb();
  const graph = await (await fetch('./graph.json')).json();
  load(graph);
  const count = (q) => run(q)[0].n;
  $('about').textContent = `Engine ready: ${count('MATCH (n) RETURN count(n) AS n')} nodes and ${count('MATCH ()-[r]->() RETURN count(r) AS n')} relationships loaded in your browser.`;

  for (const p of run(Q.plans)) $('plan').add(new Option(p.title, p.id));
  for (const f of run(Q.factors)) $('factor').add(new Option(f.name, f.id));
  const { first, last } = run(Q.range)[0];
  $('asof').min = day(first);
  $('asof').max = day(last);
  $('asof').value = day(last);
  $('q-verdicts').textContent = Q.verdicts;
  $('q-evidence').textContent = Q.evidence;
  $('q-whatif').textContent = Q.whatif;

  $('plan').addEventListener('change', () => { selected = null; showVerdicts(); });
  $('asof').addEventListener('change', showVerdicts);
  $('factor').addEventListener('change', showWhatIf);
  showVerdicts();
  showWhatIf();
}

main().catch((err) => {
  const p = $('about');
  p.className = 'err';
  p.textContent = `The demo could not start: ${err.message}`;
});
