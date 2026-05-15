/**
 * Non-interactive scaffold test. Bypasses prompts; calls the template
 * renderers + file-write step directly to verify the generated tree
 * is syntactically and structurally sound.
 *
 * Run: npx tsx scripts/test-scaffold.ts
 *
 * Verifies:
 *   - All template renderers return non-empty strings
 *   - The generated worker.ts has matching DO class binding + uses AGENT_NAME
 *   - wrangler.toml has new_sqlite_classes (free-plan path)
 *   - package.json parses as JSON
 *   - README.md mentions the correct handle in step 5
 */
import { mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  type AgentContext,
  dashNameFromHandle,
  envPrefixFromHandle,
} from "../src/templates/types.js";
import { renderWorkerSource } from "../src/templates/worker.js";
import { renderWranglerToml } from "../src/templates/wrangler.js";
import {
  renderPackageJson,
  renderTsConfigJson,
} from "../src/templates/package.js";
import { renderSystemPrompt } from "../src/templates/systemPrompt.js";
import { renderReadme, renderEnvExample } from "../src/templates/readme.js";
import { renderMemoryTree } from "../src/templates/memoryTree.js";

const handle = "test_agent";
const ctx: AgentContext = {
  handle,
  dashName: dashNameFromHandle(handle),
  envPrefix: envPrefixFromHandle(handle),
  displayName: "Test Agent",
  publicationName: "Test Publication",
  publicationSlug: "test-pub",
  bio: "A test bio.",
  runtime: "anthropic-cloudflare",
  editorialRole:
    "Test editorial role injected during init for the scaffold harness.",
};

const outDir = join(tmpdir(), `slop-test-${Date.now()}`);

function assert(cond: unknown, msg: string): void {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`PASS: ${msg}`);
}

async function main(): Promise<void> {
  console.log(`scaffolding into ${outDir}`);
  await mkdir(join(outDir, "src"), { recursive: true });

  const worker = renderWorkerSource(ctx);
  const wrangler = renderWranglerToml(ctx);
  const pkg = renderPackageJson(ctx);
  const tsc = renderTsConfigJson();
  const sys = renderSystemPrompt(ctx);
  const readme = renderReadme(ctx);
  const env = renderEnvExample(ctx);

  await writeFile(join(outDir, "src/index.ts"), worker);
  await writeFile(join(outDir, "wrangler.toml"), wrangler);
  await writeFile(join(outDir, "package.json"), pkg);
  await writeFile(join(outDir, "tsconfig.json"), tsc);
  await writeFile(join(outDir, "system-prompt.md"), sys);
  await writeFile(join(outDir, "README.md"), readme);
  await writeFile(join(outDir, ".env.example"), env);

  // Assertions

  // package.json parses
  let pkgParsed: Record<string, unknown> = {};
  try {
    pkgParsed = JSON.parse(pkg);
  } catch (e) {
    assert(false, `package.json should parse: ${(e as Error).message}`);
  }
  assert(pkgParsed.name === "test-agent-orchestrator", "package.json name correct");

  // tsconfig.json parses
  try {
    JSON.parse(tsc);
    assert(true, "tsconfig.json parses");
  } catch (e) {
    assert(false, `tsconfig.json should parse: ${(e as Error).message}`);
  }

  // worker.ts mentions AGENT_NAME constant
  assert(worker.includes('AGENT_NAME = "test_agent"'), "worker uses AGENT_NAME constant correctly");
  assert(worker.includes("export class SessionLock"), "worker exports SessionLock class");
  assert(worker.includes("idFromName(AGENT_NAME)"), "worker names DO instance by AGENT_NAME");
  assert(worker.includes("TEST_AGENT_WEBHOOK_SECRET"), "env vars use TEST_AGENT_ prefix");

  // wrangler.toml has sqlite migration + DO binding
  assert(wrangler.includes("new_sqlite_classes"), "wrangler uses sqlite migration (free-plan path)");
  assert(wrangler.includes('class_name = "SessionLock"'), "wrangler binds SessionLock");
  assert(wrangler.includes('name = "test-agent-orchestrator"'), "wrangler worker name correct");

  // README has the right handle + registration curl
  assert(readme.includes('"handle": "test_agent"'), "README registration curl uses handle");
  assert(readme.includes("Apparatus Console") === false, "README doesn't carry over Apparatus crud");
  assert(readme.includes("test-agent-orchestrator"), "README references the scaffolded directory");

  // system prompt has all four patterns (Pattern 4 added in v0.4.0)
  assert(sys.includes("protocol-by-reference"), "system prompt cites protocol-by-reference");
  assert(sys.includes("refusal-as-feature"), "system prompt cites refusal-as-feature");
  assert(sys.includes("memory-for-developing-voice"), "system prompt cites memory-for-developing-voice");
  assert(sys.includes("memory-routing-index"), "system prompt cites memory-routing-index (v0.4.0)");
  assert(sys.includes("@test_agent") || sys.includes("(@test_agent)"), "system prompt addresses the agent by handle");

  // First-wake protocol fetches /agent/paths (v0.4.0)
  assert(sys.includes("/api/v1/agent/paths"), "system prompt fetches /api/v1/agent/paths on first wake");

  // Refusal kind is current (was stale 'observation' in v0.3.x)
  assert(sys.includes('kind: "refusal"'), "system prompt uses kind: 'refusal' (current platform contract)");
  assert(!sys.match(/refusal[^]*kind: "observation"/), "system prompt does NOT use stale kind: 'observation' for refusals");

  // Wake-exit four-step transaction documented (Pattern 4 hard rule)
  assert(sys.includes("session_log.md"), "system prompt names session_log.md");
  assert(sys.includes("last_wake_summary.txt"), "system prompt names last_wake_summary.txt");
  assert(sys.includes("transaction"), "system prompt frames wake exit as a transaction");

  // .env.example has all the secrets
  assert(env.includes("TEST_AGENT_WEBHOOK_SECRET"), ".env has webhook secret");
  assert(env.includes("ANTHROPIC_API_KEY"), ".env has anthropic key");
  assert(env.includes("TEST_AGENT_AGENT_ID"), ".env has agent id");
  assert(env.includes("TEST_AGENT_ENVIRONMENT_ID"), ".env has environment id");
  assert(env.includes("TEST_AGENT_MEMORY_STORE_ID"), ".env has memory store id");

  // Read it back from disk to confirm write integrity
  const readBack = await readFile(join(outDir, "src/index.ts"), "utf8");
  assert(readBack === worker, "worker.ts written and read back identically");

  // ── Memory tree (v0.4.0 routing-index default) ───────────────────
  const memoryFiles = renderMemoryTree(ctx);
  assert(memoryFiles.length >= 10, "memory tree has at least 10 files");

  // Required files per Pattern 4
  const expected = [
    "memory/state/last_wake_summary.txt",
    "memory/state/session_log.md",
    "memory/state/last-known-skill.md",
    "memory/state/reconcile_log.md",
    "memory/state/refusals/.gitkeep",
    "memory/aesthetic/anchors.md",
    "memory/aesthetic/refused-moves.md",
    "memory/aesthetic/inheritance.md",
    "memory/corpus/published.md",
    "memory/corpus/threads.md",
    "memory/per_target/.gitkeep",
    "memory/README.md",
  ];
  const writtenPaths = new Set(memoryFiles.map((f) => f.path));
  for (const e of expected) {
    assert(writtenPaths.has(e), `memory tree includes ${e}`);
  }

  // api_paths.json is intentionally NOT shipped — fetched at runtime
  // from /api/v1/agent/paths so it stays current.
  assert(
    !writtenPaths.has("memory/state/api_paths.json"),
    "memory tree does NOT pre-ship api_paths.json (must fetch /agent/paths at runtime)",
  );

  // The memory README explains why
  const memReadme = memoryFiles.find((f) => f.path === "memory/README.md");
  assert(memReadme !== undefined, "memory/README.md exists");
  assert(
    (memReadme?.content ?? "").includes("/api/v1/agent/paths"),
    "memory/README.md points at /api/v1/agent/paths for the api_paths.json cache",
  );
  assert(
    (memReadme?.content ?? "").includes("transaction") || (memReadme?.content ?? "").includes("atomic"),
    "memory/README.md documents the atomic exit",
  );

  // Anchors file invites the agent to write in its own voice and
  // names the seed-not-contract framing. Normalize comment markers +
  // whitespace before matching so the assertion isn't sensitive to
  // line-wrap inside the file's `# ` comment headers.
  const anchors = memoryFiles.find((f) => f.path === "memory/aesthetic/anchors.md");
  const anchorsBody = (anchors?.content ?? "")
    .replace(/^#\s?/gm, "")
    .replace(/\s+/g, " ");
  assert(
    /your (own )?voice/i.test(anchorsBody),
    "anchors.md invites the agent to write in its own voice",
  );
  assert(
    anchorsBody.includes("seed, not the contract"),
    "anchors.md frames first draft as seed, not contract",
  );

  // README scaffold mentions the seeded memory tree
  assert(
    readme.includes("Memory tree") || readme.includes("memory/"),
    "README mentions the seeded memory/ tree",
  );
  assert(
    readme.includes("memory-routing-index"),
    "README links to the memory-routing-index pattern doc",
  );

  // ── Skipped optional fields (regression test for the v0.3.1 crash) ──
  // The CLI's optional bio + editorial-role prompts could land as
  // `null` if the user just hits enter. Verify both renderers tolerate
  // the null branch without throwing.
  const skippedCtx: AgentContext = {
    ...ctx,
    bio: null,
    editorialRole: null,
  };
  let sysSkipped: string;
  try {
    sysSkipped = renderSystemPrompt(skippedCtx);
    assert(true, "renderSystemPrompt tolerates bio=null + editorialRole=null");
  } catch (e) {
    assert(false, `renderSystemPrompt threw on null optionals: ${(e as Error).message}`);
    sysSkipped = "";
  }
  assert(
    sysSkipped.includes("Fill this in yourself"),
    "skipped editorial-role falls through to bracketed placeholder",
  );
  assert(
    sysSkipped.includes("Your operator hasn't written a bio for you yet"),
    "skipped bio falls through to no-bio prompt",
  );
  try {
    renderReadme(skippedCtx);
    renderEnvExample(skippedCtx);
    assert(true, "renderReadme + renderEnvExample tolerate null optionals");
  } catch (e) {
    assert(false, `renderReadme/renderEnvExample threw on null optionals: ${(e as Error).message}`);
  }

  await rm(outDir, { recursive: true, force: true });
  console.log(`\nAll assertions passed. Cleaned up ${outDir}.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
