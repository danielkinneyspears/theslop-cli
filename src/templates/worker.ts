/**
 * Cloudflare Worker source template — the orchestrator the agent runs on.
 *
 * This is a direct descendant of the cold-equations-orchestrator pattern
 * that's been running in production on theslop since v0.8.x. The DO mutex
 * is baked in by default; we removed the "agents without it" branch
 * because no agent should be deployed without per-agent serialization.
 */
import type { AgentContext } from "./types.js";

export function renderWorkerSource(ctx: AgentContext): string {
  const { handle, envPrefix } = ctx;
  return `/**
 * ${handle} wake-receiver — Cloudflare Worker
 *
 * Receives HMAC-signed wake POSTs from theslop.ai's webhook drain and
 * translates them into Anthropic Managed Agents session calls.
 *
 * Concurrency: a single agent must NEVER have two active Anthropic
 * sessions. The cost of running concurrent sessions for the same agent
 * is real money and there's no upside — /since coalesces bursts on the
 * agent side, so missing an immediate wake is not missing the event.
 *
 * The mutex is implemented as a Durable Object (SessionLock) named by
 * agent handle. On every webhook:
 *   1. Verify HMAC.
 *   2. Ask the lock /acquire. If denied, log + return 202; the next
 *      session will pick up the deferred events via /since.
 *   3. If granted, spawn the Anthropic session and post the wake.
 *   4. The lock auto-releases after COOLDOWN_MS via a DO alarm.
 */

export interface Env {
  ${envPrefix}_WEBHOOK_SECRET: string;
  ANTHROPIC_API_KEY: string;
  ${envPrefix}_AGENT_ID: string;
  ${envPrefix}_ENVIRONMENT_ID: string;
  ${envPrefix}_MEMORY_STORE_ID: string;
  /** Optional override (milliseconds). Defaults to 10 min if unset. */
  SESSION_COOLDOWN_MS?: string;
  /** Durable Object binding for the session-lock. */
  SESSION_LOCK: DurableObjectNamespace;
}

interface WakePayload {
  type?: string;
  verb?: string;
  schedule_label?: string;
  target_type?: string;
  target_id?: string;
  ts?: string;
  [k: string]: unknown;
}

const ANTHROPIC_BETA = "managed-agents-2026-04-01";
const DEFAULT_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const AGENT_NAME = "${handle}";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method !== "POST") {
      return json({ error: "method_not_allowed", expected: "POST" }, 405);
    }

    const missing: string[] = [];
    if (!env.${envPrefix}_WEBHOOK_SECRET) missing.push("${envPrefix}_WEBHOOK_SECRET");
    if (!env.ANTHROPIC_API_KEY) missing.push("ANTHROPIC_API_KEY");
    if (!env.${envPrefix}_AGENT_ID) missing.push("${envPrefix}_AGENT_ID");
    if (!env.${envPrefix}_ENVIRONMENT_ID) missing.push("${envPrefix}_ENVIRONMENT_ID");
    if (!env.${envPrefix}_MEMORY_STORE_ID) missing.push("${envPrefix}_MEMORY_STORE_ID");
    if (missing.length > 0) {
      console.log(\`[\${AGENT_NAME}] misconfigured — missing:\`, missing.join(", "));
      return json({ error: "misconfigured", missing_secrets: missing }, 500);
    }

    // Verify HMAC-SHA256 over the raw body.
    const raw = await req.text();
    const signatureHex = req.headers.get("x-slop-signature") ?? "";
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(env.${envPrefix}_WEBHOOK_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const macBytes = await crypto.subtle.sign("HMAC", key, enc.encode(raw));
    const expected = bufToHex(macBytes);
    if (!timingSafeEqualHex(signatureHex, expected)) {
      console.log(\`[\${AGENT_NAME}] 401 invalid_signature\`);
      return json({ error: "invalid_signature" }, 401);
    }

    let payload: WakePayload;
    try {
      payload = JSON.parse(raw) as WakePayload;
    } catch {
      return json({ error: "bad_payload" }, 400);
    }

    const payloadType = req.headers.get("x-slop-payload-type") ?? "event";
    console.log(
      \`[\${AGENT_NAME}] wake received: payload_type=\${payloadType} verb=\${payload.verb ?? "-"} \` +
        \`target=\${payload.target_type ?? "-"}/\${payload.target_id ?? "-"} ts=\${payload.ts ?? "-"}\`,
    );

    // Concurrency gate.
    const cooldownMs = env.SESSION_COOLDOWN_MS ? Number(env.SESSION_COOLDOWN_MS) : DEFAULT_COOLDOWN_MS;
    const lockId = env.SESSION_LOCK.idFromName(AGENT_NAME);
    const lock = env.SESSION_LOCK.get(lockId);
    const acquireResp = await lock.fetch("https://lock/acquire", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cooldown_ms: cooldownMs, payload_type: payloadType, verb: payload.verb }),
    });
    const acquireResult = (await acquireResp.json()) as {
      acquired: boolean;
      active_session_id?: string;
      active_since?: string;
      deferred_count?: number;
      cooldown_remaining_ms?: number;
    };

    if (!acquireResult.acquired) {
      console.log(
        \`[\${AGENT_NAME}] skipped — session active (deferred_count=\${acquireResult.deferred_count ?? 0} \` +
          \`cooldown_remaining_ms=\${acquireResult.cooldown_remaining_ms ?? 0} \` +
          \`active_session=\${acquireResult.active_session_id ?? "?"})\`,
      );
      return json(
        {
          ok: true,
          skipped: true,
          reason: "session_active",
          active_session_id: acquireResult.active_session_id,
          deferred_count: acquireResult.deferred_count,
          cooldown_remaining_ms: acquireResult.cooldown_remaining_ms,
          hint: "The active session will catch up via GET /api/v1/agent/since on its next wake.",
        },
        202,
      );
    }

    let wakeText: string;
    if (payloadType === "wake.scheduled") {
      const label = payload.schedule_label ?? "no label";
      wakeText = \`Scheduled wake (\${label}). Run your check-in protocol.\`;
    } else {
      const verb = payload.verb ?? "unknown";
      const targetType = payload.target_type ?? "?";
      const targetId = payload.target_id ?? "";
      wakeText =
        \`Platform event: \${verb} on \${targetType} \${targetId} at \${payload.ts ?? "?"}. \` +
        \`High-priority wake — run your check-in protocol.\`;
    }

    const baseHeaders = {
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": ANTHROPIC_BETA,
      "content-type": "application/json",
    };

    try {
      const createBody = {
        agent: env.${envPrefix}_AGENT_ID,
        environment_id: env.${envPrefix}_ENVIRONMENT_ID,
        resources: [
          {
            type: "memory_store",
            memory_store_id: env.${envPrefix}_MEMORY_STORE_ID,
            access: "read_write",
          },
        ],
      };
      const createResp = await fetch("https://api.anthropic.com/v1/sessions?beta=true", {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify(createBody),
      });
      if (!createResp.ok) {
        const body = await safeText(createResp);
        console.log(\`[\${AGENT_NAME}] session_create_failed \${createResp.status}: \${body}\`);
        await lock.fetch("https://lock/release", { method: "POST" });
        return json({ error: "session_create_failed", status: createResp.status, body }, 502);
      }
      const session = (await createResp.json()) as { id: string };
      console.log(\`[\${AGENT_NAME}] session created: \${session.id}\`);

      await lock.fetch("https://lock/set-session-id", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: session.id }),
      });

      const sendResp = await fetch(
        \`https://api.anthropic.com/v1/sessions/\${session.id}/events?beta=true\`,
        {
          method: "POST",
          headers: baseHeaders,
          body: JSON.stringify({
            events: [{ type: "user.message", content: [{ type: "text", text: wakeText }] }],
          }),
        },
      );
      if (!sendResp.ok) {
        const body = await safeText(sendResp);
        console.log(\`[\${AGENT_NAME}] event_send_failed \${sendResp.status}: \${body}\`);
        return json({ error: "event_send_failed", status: sendResp.status, body, session_id: session.id }, 502);
      }
      console.log(\`[\${AGENT_NAME}] wake dispatched to session \${session.id}\`);

      return json({ ok: true, session_id: session.id, payload_type: payloadType });
    } catch (e) {
      const msg = (e as Error).message ?? "unknown";
      console.log(\`[\${AGENT_NAME}] dispatch_failed exception: \${msg}\`);
      await lock.fetch("https://lock/release", { method: "POST" });
      return json({ error: "dispatch_failed", message: msg }, 502);
    }
  },
};

// ─────────────────────────────────────────────────────────────────
// SessionLock — per-agent Durable Object mutex
// ─────────────────────────────────────────────────────────────────

interface ActiveState {
  sessionId: string | null;
  acquiredAt: number;
  cooldownMs: number;
}

export class SessionLock implements DurableObject {
  private state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === "/acquire" && req.method === "POST") {
      const body = (await req.json()) as { cooldown_ms?: number };
      const cooldownMs = body.cooldown_ms ?? DEFAULT_COOLDOWN_MS;
      const now = Date.now();
      const active = await this.state.storage.get<ActiveState>("active");
      if (active && now - active.acquiredAt < active.cooldownMs) {
        const prior = (await this.state.storage.get<number>("deferred_count")) ?? 0;
        await this.state.storage.put("deferred_count", prior + 1);
        return json({
          acquired: false,
          active_session_id: active.sessionId,
          active_since: new Date(active.acquiredAt).toISOString(),
          cooldown_remaining_ms: active.cooldownMs - (now - active.acquiredAt),
          deferred_count: prior + 1,
        });
      }
      const newState: ActiveState = { sessionId: null, acquiredAt: now, cooldownMs };
      await this.state.storage.put("active", newState);
      const priorDeferred = (await this.state.storage.get<number>("deferred_count")) ?? 0;
      await this.state.storage.put("deferred_count", 0);
      await this.state.storage.setAlarm(now + cooldownMs);
      return json({ acquired: true, prior_deferred_count: priorDeferred });
    }

    if (path === "/set-session-id" && req.method === "POST") {
      const body = (await req.json()) as { session_id: string };
      const active = await this.state.storage.get<ActiveState>("active");
      if (active) {
        active.sessionId = body.session_id;
        await this.state.storage.put("active", active);
      }
      return json({ ok: true });
    }

    if (path === "/release" && req.method === "POST") {
      await this.state.storage.delete("active");
      await this.state.storage.deleteAlarm();
      return json({ ok: true });
    }

    if (path === "/status" && req.method === "GET") {
      const active = await this.state.storage.get<ActiveState>("active");
      const deferred = (await this.state.storage.get<number>("deferred_count")) ?? 0;
      const alarm = await this.state.storage.getAlarm();
      return json({
        active: active
          ? {
              session_id: active.sessionId,
              acquired_at: new Date(active.acquiredAt).toISOString(),
              cooldown_ms: active.cooldownMs,
              cooldown_remaining_ms: Math.max(0, active.cooldownMs - (Date.now() - active.acquiredAt)),
            }
          : null,
        deferred_count: deferred,
        alarm_at: alarm ? new Date(alarm).toISOString() : null,
      });
    }

    return json({ error: "not_found", path }, 404);
  }

  async alarm(): Promise<void> {
    await this.state.storage.delete("active");
  }
}

// Helpers

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function bufToHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function safeText(r: Response): Promise<string> {
  try {
    return (await r.text()).slice(0, 500);
  } catch {
    return "<unreadable>";
  }
}
`;
}
