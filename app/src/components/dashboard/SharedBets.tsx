"use client";

import React from "react";
import type { LoopAssumption, PlanBets } from "@/lib/ledger";

const pressured = (a: LoopAssumption | undefined) => a?.verdict === "under_pressure" || a?.verdict === "mixed";

/**
 * Assumptions that look independent but rest on the same upstream factor. Shown only when at least two share one, so a plan with
 * nothing hidden stays quiet. When news is already pressing on a shared factor, it says so once instead of once per assumption.
 */
export function SharedBets({ plan, assumptions }: { plan: PlanBets | undefined; assumptions: LoopAssumption[] }) {
  const shared = plan?.bets.filter((b) => b.assumptions.length > 1) ?? [];
  if (!plan || shared.length === 0) return null;
  const byId = new Map(assumptions.map((a) => [a.id, a]));
  return (
    <section aria-label="Assumptions that share a bet" className="mt-3 rounded-2xl border border-[#E8D9D6] bg-[#FFF9F7] p-4">
      <h4 className="text-sm font-bold text-[#1A1918]" data-testid="shared-bets-title">
        Your {plan.linked} assumptions are really {plan.bets.length} bet{plan.bets.length === 1 ? "" : "s"}
      </h4>
      <ul className="mt-2 space-y-3">
        {shared.map((b) => {
          const hit = b.assumptions.filter((a) => pressured(byId.get(a.id)));
          return (
            <li key={b.rootId} className="text-xs text-[#524E48]">
              <p className="font-semibold text-[#1A1918]">{b.assumptions.length} of them depend on: {b.root}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {b.assumptions.map((a) => (
                  <li key={a.id}>{a.statement} <span className="text-[11.5px] text-[#68645E]">({a.hops === 0 ? "covers it directly" : `${a.hops} step${a.hops === 1 ? "" : "s"} downstream`})</span></li>
                ))}
              </ul>
              {hit.length > 0 && (
                <p role="status" className="mt-1 rounded-lg border border-[#F5C2C2] bg-[#FDECEC] px-2 py-1 font-semibold text-[#9B1C1C]">
                  News is pressing on this one factor, so {hit.length} of these {b.assumptions.length} assumptions are affected together. Deal with {b.root} once, not {hit.length} times.
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11.5px] text-[#68645E]">
        A hint from how factors affect each other in our reviewed map, not a proof.{plan.unlinked > 0 ? ` ${plan.unlinked} assumption${plan.unlinked === 1 ? " is" : "s are"} not analysed yet.` : ""}
      </p>
    </section>
  );
}
