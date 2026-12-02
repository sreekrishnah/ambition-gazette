import { verdictOf, type LedgerAssumption, type LedgerEvent } from './beliefLedger';

export interface MissingReport { assumptionId: string; statement: string; verdict: LedgerAssumption['verdict']; outlets: number }

const SETTLED = new Set(['holding', 'under_pressure']);
const MAX_OUTLETS = 3;

const newEvent = (effect: string, outlets: number): LedgerEvent => ({
  developmentId: 'missing', headline: '', firstReported: '', effect, confidence: 1, reason: '', articles: outlets, disputed: false,
  outlets: Array.from({ length: outlets }, (_, i) => ({ publisher: `new${i}`, url: '' })),
});

/** Fewest independent outlets, reporting as one new event in either direction, that would settle the assumption. Uses the ledger's own rule. Null if already settled or out of reach. */
export function outletsToSettle(events: LedgerEvent[]): number | null {
  if (SETTLED.has(verdictOf(events))) return null;
  for (let outlets = 1; outlets <= MAX_OUTLETS; outlets++) {
    if (['supports', 'challenges'].some((effect) => SETTLED.has(verdictOf([...events, newEvent(effect, outlets)])))) return outlets;
  }
  return null;
}

/** Unsettled assumptions, cheapest to settle first: the report that would resolve each, in the order worth chasing. Pure. */
export function missingReports(ledger: LedgerAssumption[]): MissingReport[] {
  return ledger
    .flatMap((a) => { const outlets = outletsToSettle(a.events); return outlets === null ? [] : [{ assumptionId: a.id, statement: a.statement, verdict: a.verdict, outlets }]; })
    .sort((x, y) => x.outlets - y.outlets || x.statement.localeCompare(y.statement));
}
