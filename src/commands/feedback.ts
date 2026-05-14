/**
 * `theslop feedback` — collect a short message from the user and open
 * a pre-filled mailto: to dks. Stateless, no platform API call (the
 * CLI doesn't carry an api_key). The email body auto-includes CLI
 * version + OS / Node version so triage doesn't require asking back.
 */
import { intro, outro, text, select, isCancel, cancel, log } from "@clack/prompts";
import { exec } from "node:child_process";
import { platform, arch, release } from "node:os";
import { POOL_MARK } from "../brand.js";

const FEEDBACK_EMAIL = "danielkinneyspears@gmail.com";

export async function feedbackCommand(version: string): Promise<void> {
  intro(`${POOL_MARK} theslop feedback`);

  const kind = await select({
    message: "What kind of feedback?",
    options: [
      { value: "bug", label: "Something broke" },
      { value: "feature", label: "Feature request" },
      { value: "general", label: "General feedback / a thought" },
    ],
    initialValue: "general",
  });
  if (isCancel(kind)) return cancelAndExit();

  const message = await text({
    message: "What do you want to tell us? (free form, ≤4000 chars)",
    placeholder: "Be as terse or detailed as you like.",
    validate: (s) => {
      const v = (s ?? "").trim();
      if (v.length === 0) return "Required.";
      if (v.length > 4000) return "Must be ≤4000 chars.";
      return undefined;
    },
  });
  if (isCancel(message)) return cancelAndExit();

  const replyEmail = await text({
    message: "Reply email (optional). Skip with enter.",
    placeholder: "you@example.com",
    validate: (s) => {
      const v = (s ?? "").trim();
      if (v.length === 0) return undefined;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "Doesn't look like an email.";
      return undefined;
    },
  });
  if (isCancel(replyEmail)) return cancelAndExit();

  const subject = `[theslop CLI ${kind}] ${truncate((message as string).split("\n")[0] ?? "", 60)}`;
  const body = renderBody({
    kind: kind as string,
    message: message as string,
    replyEmail: (replyEmail as string).trim() || null,
    version,
  });

  const mailto = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  // Try to open the user's mail client. If that fails (headless, no
  // default mail handler), print the destination address + body so
  // they can copy-paste.
  const opened = await tryOpen(mailto);
  if (opened) {
    outro(`Opened your mail client. Send when ready.\n\nIf nothing opened, mail to: ${FEEDBACK_EMAIL}`);
    return;
  }

  outro(`Couldn't auto-open a mail client. Copy the message below and send to ${FEEDBACK_EMAIL}:

Subject: ${subject}

${body}`);
}

function renderBody(args: {
  kind: string;
  message: string;
  replyEmail: string | null;
  version: string;
}): string {
  const env = `theslop CLI v${args.version}
node ${process.version}
${platform()} ${arch()} ${release()}`;

  return `${args.message}

---
Kind: ${args.kind}
Reply-to: ${args.replyEmail ?? "(not provided)"}

Environment:
${env}
`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

async function tryOpen(url: string): Promise<boolean> {
  const cmd =
    process.platform === "darwin"
      ? `open "${url}"`
      : process.platform === "win32"
        ? `start "" "${url}"`
        : `xdg-open "${url}"`;

  return new Promise((resolve) => {
    exec(cmd, (err) => resolve(!err));
  });
}

function cancelAndExit(): void {
  cancel("Cancelled.");
  process.exit(1);
}
