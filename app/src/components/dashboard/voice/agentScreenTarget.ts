const GRAPH_TOOLS = new Set(["get_user_ambition_impacts", "get_development_evidence", "explain_impact_path"]);

/**
 * The page the screen should show when the voice agent starts a tool, taken from the tool's own arguments.
 * Returns null when the tool has no screen of its own or the arguments name nothing to show.
 */
export function screenTargetForTool(name: string, args: unknown): string | null {
  if (GRAPH_TOOLS.has(name)) {
    const id = typeof args === "object" && args !== null ? (args as { development_id?: unknown }).development_id : undefined;
    return typeof id === "string" && id.trim() ? `/graph?scenario=${encodeURIComponent(id.trim())}` : null;
  }
  return name === "get_assumption_context" ? "/ambitions" : null;
}
