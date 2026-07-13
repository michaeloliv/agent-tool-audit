# agent-tool-audit

Audit **tool exposure drift** in AI agent platforms.

## The problem

Most agent platforms are **default-allow**: when a developer registers a new
tool, every agent can call it immediately. Nobody decided that — it's just what
happens when no policy exists. The exposure is invisible until an agent uses a
tool it was never meant to see (send a message, delete a file, hit a paid API).

This is the agent-era version of an unfirewalled port: not a bug in any single
component, but an unowned default.

## What this does

A zero-dependency Node CLI that:

1. Reads your platform's **tool registry**, **policy rows** and (optionally)
   **handler-gated tools** as plain JSON — you export them however fits your stack.
2. Classifies every tool: `global-allow` (no policy anywhere → exposed to all
   agents), `scoped` (has allow/deny rows) or `gated` (fail-closed check inside
   the handler).
3. Diffs against the previous snapshot. A **new tool showing up as
   global-allow** means nobody classified it → **exit 3** + report.
4. Optionally flags **agents with zero policy rows** — a sign they were
   provisioned outside your deny-at-birth path.

Wire exit 3 into CI or a cron watchdog and you catch exposure drift the day it
happens, not months later during an incident review.

## Usage

```bash
node audit.mjs \
  --tools examples/tools.json \
  --policies examples/policies.json \
  --gated examples/gated.json \
  --agents examples/agents.json \
  --allow-no-policy admin_agent
```

Flags: `--json` (CI output), `--no-write` (dry run), `--snapshot <path>`.

Exit codes: `0` clean · `3` new unclassified exposure detected · `1` error.

## Input formats

```jsonc
// tools.json — every tool name in your registry
["web_search", "send_message", "delete_file"]

// policies.json — your allowlist/denylist rows, flattened
[{ "agent": "support_bot", "tool": "send_message", "effect": "allow" }]

// gated.json — tools whose access is enforced inside the handler (fail-closed)
["delete_file"]

// agents.json — every agent, to detect zero-policy provisioning drift
["support_bot", "research_bot", "admin_agent"]
```

## Design notes

- **Audit, don't enforce.** Changing default-allow to default-deny is a product
  decision with breakage risk. Making exposure *visible* is free and immediate —
  do it first. This tool deliberately changes nothing.
- **Snapshot diff, not point-in-time.** A list of 40 exposed tools gets ignored.
  "1 NEW tool appeared unclassified since yesterday" gets acted on.
- **Gated ≠ unclassified.** A tool guarded by a fail-closed check in its own
  handler has no policy rows but is not an accident. Declare it in the gated
  manifest so the audit stays quiet.

Born from a production multi-agent platform where a new tool silently shipped
exposed to all seven agents. Extracted and generalized.

## License

MIT
