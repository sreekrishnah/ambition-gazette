"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleDashed, Clock3, Plus, ShieldCheck, TriangleAlert, X, Calendar, Tag } from "lucide-react";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { AgentWidget } from "@/components/dashboard/AgentWidget";
import { ReassessPrompt } from "@/components/ReassessPrompt";
import { GazetteSelect } from "@/components/common/GazetteSelect";
import { GazetteDateTimePicker } from "@/components/common/GazetteDateTimePicker";
import api from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { ActionCommitment, Ambition, ExecutionProfile } from "@/types/api";

const active = new Set(["proposed", "accepted", "scheduled", "in_progress", "blocked"]);
const label: Record<string, string> = {
  proposed: "Proposal",
  accepted: "Accepted",
  scheduled: "Scheduled",
  in_progress: "In progress",
  blocked: "Blocked",
  completed: "Completed",
  dismissed: "Dismissed",
  superseded: "Superseded",
  expired: "Expired",
};

export default function ActionsView() {
  const [commitments, setCommitments] = useState<ActionCommitment[]>([]);
  const [profile, setProfile] = useState<ExecutionProfile | null>(null);
  const [ambitions, setAmbitions] = useState<Ambition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ActionCommitment | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const deepLinked = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, p, a] = await Promise.all([
        api.getCommitments(),
        api.getExecutionProfile(),
        api.getAmbitions(),
      ]);
      setCommitments(c.commitments);
      const id = new URLSearchParams(window.location.search).get("commitment");
      if (id && !deepLinked.current) {
        deepLinked.current = true;
        const m = c.commitments.find((x) => x.id === id);
        if (m) setSelected(m);
      }
      setProfile(p.profile);
      setAmbitions(a.ambitions.filter((x) => x.status.toLowerCase() === "active"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load action intelligence.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const update = async (id: string, input: Parameters<typeof api.updateCommitment>[1]) => {
    try {
      await api.updateCommitment(id, input);
      setSelected(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the action update.");
    }
  };

  const outstanding = commitments.filter((c) => active.has(c.status));

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#FAF8F5] text-[#1A1918] flex flex-col md:flex-row font-dm-sans antialiased selection:bg-[#701A23]/15 selection:text-[#701A23]">
      <DashboardSidebar activeNav="actions" />

      <main className="flex-1 h-full overflow-y-auto min-w-0 px-3.5 sm:px-6 lg:px-8 py-3.5 sm:py-5 pb-24 md:pb-8 max-w-[1400px]">
        <DashboardHeader searchQuery="" onSearchChange={() => {}} />

        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="mt-1 font-sans text-3xl sm:text-4xl text-[#1A1918]">Next Steps</h1>
            <p className="mt-2 text-sm text-[#68645E] max-w-xl">
              Things you decided to do because of an update. When an email or update says &ldquo;Plan around this&rdquo;, it shows up here.
            </p>
          </div>
          <button
            onClick={() => setNewOpen(true)}
            className="inline-flex gap-2 items-center rounded-full bg-[#701A23] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#58141B] transition shadow-sm active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add a next step
          </button>
        </div>

        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-[#FCF4F3] border border-[#F0D5D3] p-3 text-sm text-[#9B1C1C]">
            {error}
          </p>
        )}

        <section className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { n: profile?.totals.active ?? 0, t: "Open commitments", i: CircleDashed },
            { n: profile?.totals.completed ?? 0, t: "Completed", i: CheckCircle2 },
            { n: profile?.totals.blocked ?? 0, t: "Blocked", i: TriangleAlert },
            {
              n: profile?.totals.completionRate == null ? "—" : `${profile.totals.completionRate}%`,
              t: "Completion rate",
              i: ShieldCheck,
            },
          ].map(({ n, t, i: Icon }) => (
            <div key={t} className="rounded-2xl border border-[#ECE7DF] bg-white p-4 shadow-2xs">
              <Icon className="w-4 h-4 text-[#701A23]" />
              <strong className="block mt-2 text-2xl font-sans text-[#1A1918]">{n}</strong>
              <span className="text-xs text-[#68645E]">{t}</span>
            </div>
          ))}
        </section>
        {profile?.totals.calibration != null && (
          <p className="mt-2 text-xs text-[#68645E]">
            Your expectations: {profile.totals.expectationMet} met, {profile.totals.expectationPartly} partly, {profile.totals.expectationNotMet} not met ({profile.totals.calibration}% as expected).
          </p>
        )}

        <div className="mt-6 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-6">
          <section className="rounded-2xl border border-[#ECE7DF] bg-white p-4 sm:p-5 shadow-2xs">
            <div className="flex justify-between items-center">
              <h2 className="font-sans text-xl text-[#1A1918]">Open commitments</h2>
              <span className="text-xs text-[#68645E] font-medium bg-[#FAF8F5] px-2.5 py-1 rounded-full border border-[#ECE7DF]">
                {outstanding.length} active
              </span>
            </div>
            {loading ? (
              <p className="py-10 text-sm text-[#68645E]">Loading your action center…</p>
            ) : outstanding.length === 0 ? (
              <div className="py-12 text-center">
                <CheckCircle2 className="mx-auto w-8 h-8 text-[#8C897F]" />
                <p className="mt-3 font-medium text-[#1A1918]">Nothing needs your attention.</p>
                <p className="mt-1 text-sm text-[#68645E]">Add a commitment when you decide on a next action.</p>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {outstanding.map((c) => (
                  <div key={c.id}>
                  <button
                    onClick={() => setSelected(c)}
                    className="w-full text-left rounded-xl border border-[#ECE7DF] p-4 hover:border-[#C9AAA3] hover:shadow-xs transition bg-[#FAF8F5]/50 hover:bg-white cursor-pointer"
                  >
                    <div className="flex gap-3 justify-between">
                      <div>
                        <span
                          className={`text-[9.5px] uppercase tracking-wider font-bold ${
                            c.status === "blocked" ? "text-[#B42318]" : "text-[#701A23]"
                          }`}
                        >
                          {label[c.status]} · {c.priority}
                        </span>
                        <h3 className="mt-1 font-semibold text-[14px] text-[#1A1918]">{c.title}</h3>
                        <p className="mt-1 text-xs text-[#68645E]">{c.ambitionTitle}</p>
                      </div>
                      <Clock3 className="w-4 h-4 text-[#8C897F] shrink-0" />
                    </div>
                    <p className="mt-3 text-xs text-[#68645E]">Review: {formatDateTime(c.reviewAt) ?? "No review scheduled"}</p>
                  </button>
                  <ReassessPrompt commitment={c} done={load} />
                  </div>
                ))}
              </div>
            )}
          </section>

          <aside className="rounded-2xl border border-[#ECE7DF] bg-white p-4 sm:p-5 shadow-2xs">
            <h2 className="font-sans text-xl text-[#1A1918]">Execution profile</h2>
            <p className="mt-2 text-xs leading-relaxed text-[#68645E]">
              Patterns are only based on your confirmed activity. You can correct them at any time.
            </p>
            <div className="mt-4 space-y-3">
              {profile?.observations.length ? (
                profile.observations.map((o) => (
                  <div className="rounded-xl bg-[#FAF8F5] p-3 border border-[#ECE7DF]/70" key={o.id}>
                    <p className="text-sm text-[#1A1918]">{o.statement}</p>
                    <p className="mt-1 text-[10.5px] text-[#68645E]">
                      Based on {o.evidenceCount} record{o.evidenceCount === 1 ? "" : "s"} · {Math.round(o.confidence * 100)}% confidence
                    </p>
                    {o.status === "suggested" && (
                      <div className="mt-2 flex gap-2">
                        <button
                          onClick={async () => {
                            await api.setObservationStatus(o.id, "confirmed");
                            await load();
                          }}
                          className="text-xs font-semibold text-[#701A23] hover:underline cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          onClick={async () => {
                            await api.setObservationStatus(o.id, "dismissed");
                            await load();
                          }}
                          className="text-xs text-[#68645E] hover:underline cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <p className="py-5 text-sm text-[#68645E]">Patterns will appear after you report a few outcomes.</p>
              )}
            </div>
          </aside>
        </div>
      </main>

      <AgentWidget />

      {selected && <ReviewModal commitment={selected} close={() => setSelected(null)} submit={update} />}
      {newOpen && (
        <NewModal
          ambitions={ambitions}
          close={() => setNewOpen(false)}
          saved={async (input) => {
            try {
              await api.createCommitment(input);
              setNewOpen(false);
              await load();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Could not create commitment.");
            }
          }}
        />
      )}
    </div>
  );
}

function ReviewModal({
  commitment,
  close,
  submit,
}: {
  commitment: ActionCommitment;
  close: () => void;
  submit: (id: string, input: Parameters<typeof api.updateCommitment>[1]) => void;
}) {
  const [kind, setKind] = useState<"accepted" | "progress" | "completed" | "blocked" | "rescheduled" | "dismissed">(
    commitment.status === "proposed" ? "accepted" : "progress"
  );
  const [note, setNote] = useState("");
  const [expectation, setExpectation] = useState<"met" | "partly" | "not_met" | undefined>();
  const [dateValue, setDateValue] = useState("");

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl w-full max-w-lg shadow-2xl p-5 sm:p-6 relative font-dm-sans">
        <button
          className="absolute top-4 right-4 p-1.5 rounded-full text-[#68645E] hover:text-[#1A1918] hover:bg-[#F2EDE5]/60 transition cursor-pointer"
          onClick={close}
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#701A23]">Review commitment</p>
        <h2 className="mt-1 font-sans text-2xl text-[#1A1918] pr-8">{commitment.title}</h2>

        <div className="mt-5 space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#1A1918] mb-1.5">Action Status</label>
            <GazetteSelect
              value={kind}
              onChange={(v) => setKind(v as typeof kind)}
              aria-label="Action Status"
              options={[
                ...(commitment.status === "proposed" ? [{ value: "accepted", label: "Accept this action" }] : []),
                { value: "progress", label: "Made progress" },
                { value: "completed", label: "Completed" },
                { value: "blocked", label: "Blocked" },
                { value: "rescheduled", label: "Reschedule" },
                { value: "dismissed", label: "No longer relevant" },
              ]}
            />
          </div>

          {kind === "rescheduled" && (
            <div>
              <label className="block text-xs font-semibold text-[#1A1918] mb-1.5">New Review Date &amp; Time</label>
              <GazetteDateTimePicker
                value={dateValue}
                onChange={setDateValue}
                aria-label="New Review Date and Time"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#1A1918] mb-1.5">
              {kind === "blocked" ? "What is blocking this?" : kind === "completed" ? "What happened, and what did you learn?" : "Notes & context (optional)"}
            </label>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={kind === "blocked" ? "Explain what is blocking this action..." : kind === "completed" ? "What you did, what you found, and what it changes for your plan. Your next suggestion builds on this." : "Add brief observations on progress or outcome..."}
              rows={3}
              className="gazette-input resize-none"
            />
          </div>

          {kind === "completed" && (
            <fieldset>
              <legend className="block text-xs font-semibold text-[#1A1918] mb-1.5">Did it turn out as you expected?</legend>
              {commitment.expectedOutcome && <p className="mb-1.5 text-xs text-[#68645E]">You expected: {commitment.expectedOutcome}</p>}
              <div className="flex gap-4">
                {([["met", "Yes"], ["partly", "Partly"], ["not_met", "No"]] as const).map(([value, label]) => (
                  <label key={value} className="flex items-center gap-1.5 text-xs text-[#1A1918] cursor-pointer">
                    <input type="radio" name="expectation" value={value} checked={expectation === value} onChange={() => setExpectation(value)} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>

        <div className="mt-5 flex gap-2.5 pt-3 border-t border-[#ECE7DF]">
          <button
            type="button"
            onClick={close}
            className="flex-1 py-2.5 rounded-full border border-[#D5CFC6] text-xs font-medium text-[#524E48] hover:bg-white transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={() =>
              submit(commitment.id, {
                kind,
                note,
                blocker: kind === "blocked" ? note : undefined,
                expectation: kind === "completed" ? expectation : undefined,
                reviewAt: dateValue ? new Date(dateValue).toISOString() : undefined,
                resolutionReason: kind === "completed" || kind === "dismissed" ? note : undefined,
              })
            }
            className="flex-1 rounded-full bg-[#701A23] hover:bg-[#58141B] py-2.5 text-xs font-semibold text-white shadow-sm transition active:scale-95 cursor-pointer"
          >
            Save update
          </button>
        </div>
      </div>
    </div>
  );
}

function NewModal({
  ambitions,
  close,
  saved,
}: {
  ambitions: Ambition[];
  close: () => void;
  saved: (input: {
    ambitionId: string;
    title: string;
    priority: "low" | "medium" | "high" | "urgent";
    expectedOutcome?: string;
    reviewAt?: string;
  }) => void;
}) {
  const [ambitionId, setAmbitionId] = useState(ambitions[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [outcome, setOutcome] = useState("");
  const [review, setReview] = useState("");

  const isFormValid = ambitionId && title.trim().length >= 3;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-[#FAF8F5] border border-[#E5E0D8] rounded-2xl w-full max-w-lg shadow-2xl p-5 sm:p-6 relative font-dm-sans">
        <button
          className="absolute top-4 right-4 p-1.5 rounded-full text-[#68645E] hover:text-[#1A1918] hover:bg-[#F2EDE5]/60 transition cursor-pointer"
          onClick={close}
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#701A23]">Action Center</p>
        <h2 className="mt-1 font-sans text-2xl text-[#1A1918]">New commitment</h2>
        <p className="mt-1 text-xs text-[#68645E]">Commit only to an action you choose to own and follow through on.</p>

        <div className="mt-4 space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#1A1918] mb-1.5">Associated Ambition</label>
            <GazetteSelect
              value={ambitionId}
              onChange={setAmbitionId}
              aria-label="Associated Ambition"
              options={ambitions.map((a) => ({ value: a.id, label: a.title }))}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1A1918] mb-1.5">Specific Next Action</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Identify 2 alternative packaging suppliers"
              className="gazette-input"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1A1918] mb-1.5">Expected Outcome <span className="text-[#8A847C] font-normal">(optional)</span></label>
            <input
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              placeholder="e.g. Lead time validated and supply risk reduced"
              className="gazette-input"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1A1918] mb-1.5">Priority</label>
              <GazetteSelect
                value={priority}
                onChange={(v) => setPriority(v as typeof priority)}
                aria-label="Priority"
                options={[
                  { value: "low", label: "Low priority" },
                  { value: "medium", label: "Medium priority" },
                  { value: "high", label: "High priority" },
                  { value: "urgent", label: "Urgent" },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1A1918] mb-1.5">Review Date &amp; Time</label>
              <GazetteDateTimePicker
                value={review}
                onChange={setReview}
                aria-label="Review Date and Time"
              />
            </div>
          </div>
        </div>

        <div className="mt-5 flex gap-2.5 pt-3 border-t border-[#ECE7DF]">
          <button
            type="button"
            onClick={close}
            className="flex-1 py-2.5 rounded-full border border-[#D5CFC6] text-xs font-medium text-[#524E48] hover:bg-white transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            disabled={!isFormValid}
            onClick={() =>
              saved({
                ambitionId,
                title,
                priority,
                expectedOutcome: outcome || undefined,
                reviewAt: review ? new Date(review).toISOString() : undefined,
              })
            }
            className="flex-1 rounded-full bg-[#701A23] hover:bg-[#58141B] py-2.5 text-xs font-semibold text-white shadow-sm transition active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            Create commitment
          </button>
        </div>
      </div>
    </div>
  );
}
