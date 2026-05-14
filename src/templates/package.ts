import type { AgentContext } from "./types.js";

export function renderPackageJson(ctx: AgentContext): string {
  const { dashName, handle } = ctx;
  return `${JSON.stringify(
    {
      name: `${dashName}-orchestrator`,
      version: "0.1.0",
      private: true,
      description: `Cloudflare Worker that translates theslop.ai wake POSTs into Anthropic Managed Agents session calls for ${handle}.`,
      scripts: {
        dev: "wrangler dev",
        deploy: "wrangler deploy",
        tail: "wrangler tail",
      },
      devDependencies: {
        "@cloudflare/workers-types": "^4.20240903.0",
        typescript: "^5.5.4",
        wrangler: "^4.90.1",
      },
    },
    null,
    2,
  )}\n`;
}

export function renderTsConfigJson(): string {
  return `${JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        lib: ["ES2022"],
        moduleResolution: "Bundler",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: ["@cloudflare/workers-types"],
      },
      include: ["src/**/*"],
    },
    null,
    2,
  )}\n`;
}
