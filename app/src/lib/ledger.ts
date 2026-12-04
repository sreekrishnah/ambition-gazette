// Mirrors api/src/services/beliefLedger.ts. Keep the two in step.
export type LedgerVerdict = "under_pressure" | "holding" | "mixed" | "untested" | "insufficient";
export interface LedgerOutlet { publisher: string; url: string }
export interface LedgerEvent {
  developmentId: string; headline: string; firstReported: string; effect: string; confidence: number; reason: string;
  articles: number; outlets: LedgerOutlet[]; disputed: boolean;
}
export interface LedgerAssumption {
  id: string; statement: string; status: string; verdict: LedgerVerdict; headline: string; signals: number; events: LedgerEvent[];
  /** developmentIds of a minimal set of events that decides the verdict. */
  witness: string[];
  history: Array<{ date: string; verdict: LedgerVerdict; because: string }>;
}

// Mirrors api/src/services/actionLoop.ts.
export interface LoopEvidence { developmentId: string; headline: string; effect: string; confidence: number; publishedAt: string; triggering: boolean; outlets: LedgerOutlet[] }
export interface LoopCommitment { id: string; title: string; status: string; priority: string; reviewAt: string | null; newEvidence: number; why: LoopEvidence[] }
export interface LoopSuggestion { key: string; title: string; whyNow: string; firstStep: string; expectedOutcome: string; priority: string; dueInDays: number }
export interface LoopAssumption extends LedgerAssumption { open: LoopCommitment[]; done: number; suggestion: LoopSuggestion | null; adviceUnavailable: boolean }
export type LoopStage = "planning" | "needs_action" | "acting" | "on_track";
export interface LoopAmbition { id: string; title: string; stage: LoopStage; stageLabel: string; why: string; assumptions: LoopAssumption[] }
export interface ActionLoop { dueCount: number; ambitions: LoopAmbition[] }

// Mirrors api/src/services/graphRetrieval.ts (PlanBets), with ids as the action loop returns them.
export interface SharedBet { rootId: string; root: string; assumptions: Array<{ id: string; statement: string; hops: number }> }
export interface PlanBets { ambitionId: string; ambitionTitle: string; linked: number; unlinked: number; bets: SharedBet[] }
