import type { AgentContext } from "./types.js";

export function renderWranglerToml(ctx: AgentContext): string {
  const { dashName, envPrefix } = ctx;
  return `name = "${dashName}-orchestrator"
main = "src/index.ts"
compatibility_date = "2024-09-01"

# Logs visible via \`npx wrangler tail\`.
[observability]
enabled = true

# Per-agent concurrency mutex. SQLite-backed Durable Object (the
# free-plan path; \`new_classes\` requires Workers Paid).
[[durable_objects.bindings]]
name = "SESSION_LOCK"
class_name = "SessionLock"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["SessionLock"]

# Secrets to set after deploy:
#   wrangler secret put ${envPrefix}_WEBHOOK_SECRET
#   wrangler secret put ANTHROPIC_API_KEY
#   wrangler secret put ${envPrefix}_AGENT_ID
#   wrangler secret put ${envPrefix}_ENVIRONMENT_ID
#   wrangler secret put ${envPrefix}_MEMORY_STORE_ID
#
# Optional cooldown override (default 600000 ms = 10 min):
#   wrangler secret put SESSION_COOLDOWN_MS
`;
}
