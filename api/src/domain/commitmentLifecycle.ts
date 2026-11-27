export const TERMINAL_COMMITMENT_STATUSES = ['completed', 'dismissed', 'superseded', 'expired'] as const;
export const COMMITMENT_STATUSES = ['proposed', 'accepted', 'scheduled', 'in_progress', 'blocked', ...TERMINAL_COMMITMENT_STATUSES] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];

const transitions: Record<CommitmentStatus, readonly CommitmentStatus[]> = {
  proposed: ['accepted', 'dismissed'],
  accepted: ['scheduled', 'in_progress', 'blocked', 'dismissed', 'superseded'],
  scheduled: ['in_progress', 'blocked', 'completed', 'dismissed', 'superseded'],
  in_progress: ['scheduled', 'blocked', 'completed', 'dismissed', 'superseded'],
  blocked: ['scheduled', 'in_progress', 'dismissed', 'superseded'],
  completed: [], dismissed: [], superseded: [], expired: [],
};

export function canTransition(from: CommitmentStatus, to: CommitmentStatus): boolean {
  return transitions[from].includes(to);
}

export function isTerminal(status: CommitmentStatus): boolean {
  return (TERMINAL_COMMITMENT_STATUSES as readonly string[]).includes(status);
}

export function normalizeAction(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
