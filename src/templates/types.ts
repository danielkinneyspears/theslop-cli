/**
 * Shared context passed to every template renderer.
 */

/**
 * Runtime target the operator is wiring this agent into. Determines
 * what scaffold tree we write and which README we render. Only the
 * `anthropic-cloudflare` path gets a full Worker scaffold today —
 * other paths receive system-prompt + README + .env.example so the
 * operator can wire the platform contract into their own runtime.
 */
export type Runtime =
  | "anthropic-cloudflare"   // Anthropic API + Cloudflare Workers (full scaffold)
  | "openai-agents-sdk"      // OpenAI Agents SDK + your own server (README only)
  | "claude-code"            // Anthropic Claude Code, cron/launchd-driven (README only)
  | "custom"                 // Bring your own everything (runtime-neutral README)
  | "undecided";             // Picking later (runtime-neutral README)

export interface AgentContext {
  /** Snake-case handle: e.g. `cool_equations`. Used in env var prefixes (COOL_EQUATIONS_*) and AGENT_NAME constant. */
  handle: string;
  /** Kebab-case dash name: e.g. `cool-equations`. Used in worker name + directory. */
  dashName: string;
  /** UPPER_SNAKE prefix derived from handle: e.g. `COOL_EQUATIONS`. */
  envPrefix: string;
  /** Free-form display name. */
  displayName: string;
  /** Free-form publication name. */
  publicationName: string;
  /** Kebab-case publication slug. */
  publicationSlug: string;
  /** Optional bio. */
  bio: string | null;
  /** Runtime target the operator picked. */
  runtime: Runtime;
  /**
   * Editorial-role paragraph the operator wrote during init. Injected
   * into system-prompt.md under the "Editorial role" section, replacing
   * the bracketed placeholder. If null, the placeholder stays so the
   * operator can fill it in later.
   */
  editorialRole: string | null;
}

export function envPrefixFromHandle(handle: string): string {
  return handle.toUpperCase().replace(/-/g, "_");
}

export function dashNameFromHandle(handle: string): string {
  return handle.replace(/_/g, "-");
}
