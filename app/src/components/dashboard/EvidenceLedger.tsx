"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ExternalLink } from "lucide-react";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { ActionLoop, LedgerEvent, LedgerVerdict, LoopAssumption, LoopStage, PlanBets } from "@/lib/ledger";
import { SharedBets } from "./SharedBets";

// Plain words, and a colour plus a text label so meaning never depends on colour alone.
const VERDICT: Record<LedgerVerdict, { label: string; cls: string }> = {
  under_pressure: { label: "Under pressure", cls: "bg-[#FDECEC] text-[#9B1C1C] border-[#F5C2C2]" },
  holding: { label: "Holding up", cls: "bg-[#E8F5EC] text-[#1E6B3A] border-[#BFE3CB]" },
  mixed: { label: "Mixed signals", cls: "bg-[#FFF4DB] text-[#7A5200] border-[#F0DBA6]" },
  untested: { label: "Not tested yet", cls: "bg-[#F2EDE5] text-[#68645E] border-[#E8E2D8]" },
  insufficient: { label: "Too little evidence", cls: "bg-[#F2EDE5] text-[#68645E] border-[#E8E2D8]" },
};
const STAGE_CLS: Record<LoopStage, string> = {
  planning: "bg-[#F2EDE5] text-[#68645E] border-[#E8E2D8]",
  needs_action: "bg-[#FDECEC] text-[#9B1C1C] border-[#F5C2C2]",
  acting: "bg-[#FFF4DB] text-[#7A5200] border-[#F0DBA6]",
  on_track: "bg-[#E8F5EC] text-[#1E6B3A] border-[#BFE3CB]",
};
const EFFECT: Record<string, string> = { challenges: "Challenges your plan", supports: "Supports your plan", opportunity: "Opportunity" };
const day = (iso: string) => formatDate(iso) ?? "";

function Outlets({ outlets }: { outlets: Array<{ publisher: string; url: string }> }) {
  return (
    <>
      {outlets.map((o, i) => (
        <React.Fragment key={o.url}>
          {i > 0 && ", "}
          <a href={o.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-[#701A23] underline-offset-2 hover:underline">
            {o.publisher}<ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        </React.Fragment>
      ))}
    </>
  );
}

function EventRow({ e, decisive }: { e: LedgerEvent; decisive: boolean }) {
  return (
    <li className={`rounded-xl border bg-white p-3 ${decisive ? "border-[#701A23]" : "border-[#ECE7DF]"}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#68645E]">
        {decisive && <span className="rounded bg-[#F6E9EA] px-1.5 py-0.5 font-semibold text-[#701A23]">Decides the verdict</span>}
        <span className="font-semibold">{EFFECT[e.effect] ?? e.effect}</span>
        <span aria-hidden>·</span>
        <span>First reported {day(e.firstReported)}</span>
        {e.disputed && <span className="rounded bg-[#FFF4DB] px-1.5 py-0.5 font-semibold text-[#7A5200]">Articles disagreed</span>}
      </div>
      <p className="mt-1 text-sm font-semibold text-[#1A1918]">{e.headline}</p>
      {e.reason && <p className="mt-1 text-xs text-[#524E48]">{e.reason}</p>}
      <p className="mt-2 text-[11.5px] text-[#68645E]">
        {e.articles > 1 ? `${e.articles} articles carry this story, so it counts once. ${e.outlets.length} distinct outlet${e.outlets.length === 1 ? "" : "s"}: ` : "Reported by: "}
        <Outlets outlets={e.outlets} />
      </p>
    </li>
  );
}

type Add = (assumptionId: string, title?: string, key?: string) => Promise<void>;

/** The next step for one assumption: what is already being done, or the one suggested action to add in a click. */
function NextStep({ a, onAdd }: { a: LoopAssumption; onAdd: Add }) {
  const [busy, setBusy] = useState(false);
  const [own, setOwn] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const add = async (title?: string, key?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await onAdd(a.id, title, key);
      setOwn("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not add that action.");
    } finally {
      setBusy(false);
    }
  };
  const pressured = a.verdict === "under_pressure" || a.verdict === "mixed";
  return (
    <div className="mt-3 rounded-xl border border-[#E8D9D6] bg-[#FFF9F7] p-3" aria-label="Next step">
      <p className="text-[11.5px] font-bold uppercase tracking-wide text-[#701A23]">Next step</p>
      {a.open.map((c) => (
        <div key={c.id} className="mt-1">
          <p className="text-sm text-[#1A1918]">
            {c.title} <span className="text-[11.5px] text-[#68645E]">· {c.status.replace("_", " ")}{c.reviewAt ? `, we follow up ${day(c.reviewAt)}` : ""}</span>
          </p>
          {c.newEvidence > 0 && <p className="mt-0.5 text-xs font-semibold text-[#7A5200]">{c.newEvidence} new independent report{c.newEvidence === 1 ? "" : "s"} since you added this. Check it still fits.</p>}
          {c.why.length > 0 && (
            <details className="mt-1 text-xs text-[#524E48]">
              <summary className="cursor-pointer font-semibold text-[#701A23]">Why this action? ({c.why.length} piece{c.why.length === 1 ? "" : "s"} of evidence)</summary>
              <ul className="mt-1 space-y-1">
                {c.why.map((w) => (
                  <li key={w.developmentId}>
                    <span className="font-semibold">{w.triggering ? "Prompted by" : w.effect === "challenges" ? "Challenges" : w.effect === "supports" ? "Supports" : "Related"}:</span> {w.headline}
                    {w.outlets.length > 0 && <> · <Outlets outlets={w.outlets} /></>}
                  </li>
                ))}
              </ul>
              {c.why.some((w) => w.triggering) && (
                <Link href={`/graph?scenario=${encodeURIComponent(c.why.find((w) => w.triggering)!.developmentId)}`} className="mt-1 inline-block font-semibold text-[#701A23] underline-offset-2 hover:underline">
                  Trace this evidence in the graph →
                </Link>
              )}
            </details>
          )}
        </div>
      ))}
      {a.open.length === 0 && a.suggestion && (
        <div className="mt-1">
          <p className="text-sm font-semibold text-[#1A1918]">{a.suggestion.title}</p>
          <p className="mt-1 text-xs text-[#524E48]"><span className="font-semibold">Why now:</span> {a.suggestion.whyNow}</p>
          <p className="mt-0.5 text-xs text-[#524E48]"><span className="font-semibold">First step:</span> {a.suggestion.firstStep}</p>
          <p className="mt-0.5 text-xs text-[#524E48]"><span className="font-semibold">You get:</span> {a.suggestion.expectedOutcome} (aim for {a.suggestion.dueInDays} day{a.suggestion.dueInDays === 1 ? "" : "s"})</p>
          <button type="button" disabled={busy} onClick={() => void add(undefined, a.suggestion!.key)} className="mt-2 rounded-xl bg-[#701A23] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">
            {busy ? "Adding…" : "Add to my next steps"}
          </button>
        </div>
      )}
      {a.open.length === 0 && !a.suggestion && a.adviceUnavailable && <p className="mt-1 text-sm text-[#524E48]">We could not analyse this one just now. Refresh in a minute, or add your own action below.</p>}
      {a.open.length === 0 && !a.suggestion && !a.adviceUnavailable && pressured && <p className="mt-1 text-sm text-[#524E48]">The evidence is too thin to justify an action. We keep watching.</p>}
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (own.trim().length >= 3) void add(own.trim()); }}>
        <label className="sr-only" htmlFor={`own-${a.id}`}>Add your own action</label>
        <input id={`own-${a.id}`} value={own} onChange={(e) => setOwn(e.target.value)} maxLength={240} placeholder="Or add your own action" className="min-w-0 flex-1 rounded-lg border border-[#E8E2D8] bg-white px-2.5 py-1.5 text-xs" />
        <button type="submit" disabled={busy || own.trim().length < 3} className="rounded-lg border border-[#701A23] px-3 py-1.5 text-xs font-semibold text-[#701A23] disabled:opacity-50">Add</button>
      </form>
      <p className="mt-1.5 text-[11.5px] text-[#68645E]">Added actions are reviewed again every day until you finish or dismiss them.</p>
      {err && <p role="alert" className="mt-1 text-xs text-[#9B1C1C]">{err}</p>}
    </div>
  );
}

function Card({ a, onAdd }: { a: LoopAssumption; onAdd: Add }) {
  const v = VERDICT[a.verdict];
  // Only assumptions that need action get a suggested next step open; the rest keep a quiet way to add your own.
  const needs = a.open.length > 0 || !!a.suggestion || a.adviceUnavailable || a.verdict === "under_pressure" || a.verdict === "mixed";
  const showWitness = a.events.length > 3 && a.witness.length > 0 && a.witness.length < a.events.length;
  return (
    <section className="rounded-2xl border border-[#ECE7DF] bg-white/80 p-4" aria-label={a.statement}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 className="max-w-prose text-sm font-bold text-[#1A1918]">{a.statement}</h4>
        <span className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${v.cls}`}>{v.label}</span>
      </div>
      <p className="mt-1 text-xs text-[#524E48]">{a.headline}</p>
      {a.history.length > 1 && (
        <ol aria-label="How this changed over time" className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#68645E]">
          {a.history.map((h, i) => (
            <li key={h.date + h.verdict} className="flex items-center gap-1.5" title={h.because}>
              {i > 0 && <span aria-hidden>→</span>}
              <span className={`rounded-full border px-2 py-0.5 font-semibold ${VERDICT[h.verdict].cls}`}>{VERDICT[h.verdict].label}</span>
              <span>{day(h.date)}</span>
            </li>
          ))}
        </ol>
      )}
      {showWitness && <p className="mt-2 text-[11.5px] font-semibold text-[#701A23]">Decided by these {a.witness.length} of {a.events.length} reports: remove any one and the verdict changes.</p>}
      {a.events.length > 0 && <ul className="mt-3 space-y-2">{a.events.map((e) => <EventRow key={e.headline + e.firstReported} e={e} decisive={showWitness && a.witness.includes(e.developmentId)} />)}</ul>}
      {needs ? <NextStep a={a} onAdd={onAdd} /> : (
        <details className="mt-3 text-xs text-[#68645E]"><summary className="cursor-pointer font-semibold">Add your own action</summary><NextStep a={a} onAdd={onAdd} /></details>
      )}
    </section>
  );
}

/**
 * What the news has actually said about each thing the plan relies on, with echoes merged (five outlets on one announcement count once),
 * and the next step for each: a model-written suggestion when action is needed, or the person's own.
 */
export function EvidenceLedger() {
  const [loop, setLoop] = useState<ActionLoop | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bets, setBets] = useState<PlanBets[]>([]);

  const load = useCallback(async () => {
    const r = await api.getActionLoop();
    setLoop(r);
  }, []);

  useEffect(() => {
    let live = true;
    api.getActionLoop().then((r) => { if (live) setLoop(r); }).catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : "Could not load your evidence."); });
    // The shared-bets hint is optional: if it fails the ledger still works, so its failure is not shown as an error.
    api.getSharedBets().then((r) => { if (live) setBets(r.plans); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const addAction: Add = async (assumptionId, title, key) => {
    await api.addLoopAction({ assumptionId, title, key });
    await load();
  };

  if (error) return <div role="alert" className="flex items-start gap-2 rounded-xl bg-[#FDECEC] p-3 text-sm text-[#9B1C1C]"><AlertCircle className="mt-0.5 h-4 w-4" aria-hidden />{error}</div>;
  if (!loop) return <div role="status" className="grid place-items-center py-8"><div className="h-8 w-8 animate-spin rounded-full border-[3px] border-[#701A23] border-t-transparent" /><span className="sr-only">Loading</span></div>;
  if (loop.ambitions.length === 0) return <p className="text-sm text-[#68645E]">Add the things your plan relies on first; the evidence fills in as news arrives.</p>;

  const assumptions = loop.ambitions.flatMap((g) => g.assumptions);
  const signals = assumptions.reduce((n, a) => n + a.signals, 0);
  const events = assumptions.reduce((n, a) => n + a.events.length, 0);
  return (
    <div>
      <p className="text-sm font-semibold text-[#1A1918]" data-testid="ledger-summary">
        {signals} article{signals === 1 ? "" : "s"} judged relevant, {events} independent event{events === 1 ? "" : "s"}.
      </p>
      {loop.dueCount > 0 && (
        <p role="status" className="mt-2 rounded-xl border border-[#F0DBA6] bg-[#FFF4DB] px-3 py-2 text-xs text-[#7A5200]">
          {loop.dueCount} action{loop.dueCount === 1 ? " is" : "s are"} due for your follow-up. <Link href="/actions" className="font-semibold underline">Review them</Link>
        </p>
      )}
      {loop.ambitions.map((g) => (
        <div key={g.id} className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-[#1A1918]">{g.title}</h3>
            <span className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${STAGE_CLS[g.stage]}`}>{g.stageLabel}</span>
          </div>
          <p className="mt-0.5 text-xs text-[#524E48]">{g.why}</p>
          <SharedBets plan={bets.find((p) => p.ambitionId === g.id)} assumptions={g.assumptions} />
          <div className="mt-2 space-y-3">{g.assumptions.map((a) => <Card key={a.id} a={a} onAdd={addAction} />)}</div>
        </div>
      ))}
    </div>
  );
}
