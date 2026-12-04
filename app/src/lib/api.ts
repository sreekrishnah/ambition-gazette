/**
 * Browser API client. Calls the same-origin /api proxy, which attaches the
 * httpOnly session token server-side.
 */

import { ApiError, parseApiResponse } from "@/lib/api-error";
import { clearClientSession } from "@/lib/auth";
import type { ActionLoop, PlanBets } from "@/lib/ledger";
import type {
  AgentDayResponse,
  AgentDaysResponse,
  Assumption,
  AssumptionDecision,
  AssumptionSuggestion,
  PlanStatus,
  Evolution,
  AmbitionsResponse,
  DashboardResponse,
  LensResponse,
  StoryTimelineResponse,
  VoiceUsageResponse,
  FeedbackPayload,
  MemoryResponse,
  PipelineRunResponse,
  PipelineStatusResponse,
  WsTokenResponse,
  TenantImpactResponse,
  CrossPulseResponse,
  DevelopmentEvidenceResponse,
  AssumptionContextResponse,
  ExplainImpactPathResponse,
  CommitmentsResponse,
  ActionCommitment,
  ExecutionProfile,
} from "@/types/api";
import type { RealityGraphResponse } from "@/types/graph";

export { ApiError };

type Method = "GET" | "POST" | "PATCH" | "DELETE";

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
    credentials: "same-origin",
  });

  if (res.status === 401) {
    clearClientSession();
    window.location.replace("/login");
  }
  return parseApiResponse<T>(res);
}

export interface AmbitionUpdate {
  title: string;
  description: string;
  horizon: string;
  geography: string;
}

export const api = {
  getDashboard: () => request<DashboardResponse>("GET", "/dashboard"),
  getLens: () => request<LensResponse>("GET", "/dashboard/lens"),
  getStoryTimeline: (storyId: string) =>
    request<StoryTimelineResponse>("GET", `/story/${encodeURIComponent(storyId)}/timeline?peek=1`),
  getPlanStatus: () => request<{ success: true; plan: PlanStatus }>("GET", "/plan/status"),
  decideAssumption: (ambitionId: string, id: string, decision: AssumptionDecision) =>
    request<{ success: true; assumption: Assumption }>("POST", `/ambition/${encodeURIComponent(ambitionId)}/assumptions/${encodeURIComponent(id)}/decision`, { decision }),
  suggestAssumptions: (ambitionId: string) =>
    request<{ success: true; suggestions: AssumptionSuggestion[] }>("POST", `/ambition/${encodeURIComponent(ambitionId)}/assumptions/suggest`, {}),
  getAmbitions: () => request<AmbitionsResponse>("GET", "/ambition"),
  updateAmbition: (id: string, update: AmbitionUpdate) =>
    request<{ success: true }>("PATCH", `/ambition/${encodeURIComponent(id)}`, update),

  getAssumptions: (ambitionId: string) =>
    request<{ success: true; assumptions: Assumption[] }>("GET", `/ambition/${encodeURIComponent(ambitionId)}/assumptions`),
  addAssumption: (ambitionId: string, statement: string) =>
    request<{ success: true; assumption: Assumption }>("POST", `/ambition/${encodeURIComponent(ambitionId)}/assumptions`, { statement }),
  updateAssumption: (ambitionId: string, id: string, statement: string) =>
    request<{ success: true; assumption: Assumption }>(
      "PATCH",
      `/ambition/${encodeURIComponent(ambitionId)}/assumptions/${encodeURIComponent(id)}`,
      { statement },
    ),
  restoreAssumption: (ambitionId: string, id: string) =>
    request<{ success: true; assumption: Assumption }>(
      "PATCH",
      `/ambition/${encodeURIComponent(ambitionId)}/assumptions/${encodeURIComponent(id)}`,
      { status: "holding" },
    ),
  deleteAssumption: (ambitionId: string, id: string) =>
    request<{ success: true }>("DELETE", `/ambition/${encodeURIComponent(ambitionId)}/assumptions/${encodeURIComponent(id)}`),
  getEvolution: (ambitionId: string) =>
    request<{ success: true; evolution: Evolution }>("GET", `/ambition/${encodeURIComponent(ambitionId)}/evolution`),

  getMemory: () => request<MemoryResponse>("GET", "/memory"),
  addInterest: (topic: string) => request<{ success: true }>("POST", "/memory/interests", { topic }),
  setMemoryStatus: (id: string, status: "active" | "archived") =>
    request<{ success: true }>("PATCH", `/memory/${encodeURIComponent(id)}`, { status }),

  trackStory: (storyId: string) => request<{ success: true }>("POST", "/story/track", { storyId }),
  untrackStory: (storyId: string) => request<{ success: true }>("DELETE", "/story/track", { storyId }),
  sendFeedback: (payload: FeedbackPayload) => request<{ success: true }>("POST", "/feedback", payload),

  runPipeline: () => request<PipelineRunResponse>("POST", "/pipeline/run"),
  getPipelineStatus: () => request<PipelineStatusResponse>("GET", "/pipeline/status"),

  getVoiceUsage: () => request<VoiceUsageResponse>("GET", "/agent/usage"),
  getAgentDays: () => request<AgentDaysResponse>("GET", "/agent/days"),
  getAgentDay: (date: string) => request<AgentDayResponse>("GET", `/agent/days/${encodeURIComponent(date)}`),
  getWsToken: () => request<WsTokenResponse>("POST", "/auth/ws-token"),

  // Reality Graph Engine (Relate)
  getMyRealityGraph: () =>
    request<RealityGraphResponse>("GET", "/graph/my-reality"),
  getActionLoop: () => request<{ success: boolean } & ActionLoop>("GET", "/graph/action-loop"),
  getSharedBets: () => request<{ success: boolean; plans: PlanBets[] }>("GET", "/graph/shared-bets"),
  addLoopAction: (input: { assumptionId: string; title?: string; key?: string }) => request<{ success: boolean }>("POST", "/graph/action-loop/actions", input),
  getMyDevelopments: () =>
    request<{ success: boolean; developments: Array<{ id: string; label: string; effect: string | null; publishedAt: string }> }>("GET", "/graph/my-developments"),
  getEventImpactGraph: (developmentId: string) =>
    request<RealityGraphResponse>("GET", `/graph/event-impact/${encodeURIComponent(developmentId)}`),
  getGraphImpacts: (developmentId: string) =>
    request<TenantImpactResponse>("GET", `/graph/tenant-impact?developmentId=${encodeURIComponent(developmentId)}`),
  getCrossFounderPulse: (developmentId: string) =>
    request<CrossPulseResponse>("GET", `/graph/cross-pulse?developmentId=${encodeURIComponent(developmentId)}`),
  getDevelopmentEvidence: (developmentId: string) =>
    request<DevelopmentEvidenceResponse>("GET", `/graph/development-evidence?developmentId=${encodeURIComponent(developmentId)}`),
  getAssumptionContext: (assumptionId: string) =>
    request<AssumptionContextResponse>("GET", `/graph/assumption-context?assumptionId=${encodeURIComponent(assumptionId)}`),
  getExplainImpactPath: (developmentId: string, ambitionId: string) =>
    request<ExplainImpactPathResponse>(
      "GET",
      `/graph/explain-path?developmentId=${encodeURIComponent(developmentId)}&ambitionId=${encodeURIComponent(ambitionId)}`,
    ),
  getCommitments: () => request<CommitmentsResponse>("GET", "/commitments"),
  createCommitment: (input: { ambitionId: string; title: string; priority: "low" | "medium" | "high" | "urgent"; expectedOutcome?: string; rationale?: string; reviewAt?: string }) =>
    request<{ success: true; commitment: ActionCommitment }>("POST", "/commitments", input),
  updateCommitment: (id: string, input: { kind: "accepted" | "scheduled" | "progress" | "completed" | "blocked" | "rescheduled" | "dismissed" | "superseded" | "reassessed"; note?: string; blocker?: string; nextStep?: string; reviewAt?: string; resolutionReason?: string; expectation?: "met" | "partly" | "not_met" }) =>
    request<{ success: true; commitment: ActionCommitment }>("POST", `/commitments/${encodeURIComponent(id)}/updates`, input),
  reassessCommitment: (id: string, input: { recommendation: "continue" | "change" | "close"; reason: string; developmentId?: string }) =>
    request<{ success: true; commitment: ActionCommitment }>("POST", `/commitments/${encodeURIComponent(id)}/reassess`, input),
  getExecutionProfile: () => request<{ success: true; profile: ExecutionProfile }>("GET", "/commitments/profile"),
  setObservationStatus: (id: string, status: "confirmed" | "dismissed") => request<{ success: true }>("PATCH", `/commitments/profile/observations/${encodeURIComponent(id)}`, { status }),
};

export default api;
