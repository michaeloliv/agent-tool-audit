#!/usr/bin/env node
/**
 * agent-tool-audit — make default-allow tool exposure VISIBLE in AI agent platforms.
 *
 * The problem: in most agent frameworks, a newly registered tool is exposed to
 * every agent by default (default-allow). Nobody notices until an agent calls a
 * tool it was never meant to see. This script does not change your platform's
 * semantics — it makes the exposure auditable and catches drift over time.
 *
 * Classification:
 *   - global-allow : tool has NO policy row anywhere → born exposed to all agents.
 *   - scoped       : tool has at least one allow/deny policy row for some agent.
 *   - gated        : tool access is enforced by a fail-closed gate in the handler
 *                    itself (declared in the gated manifest), not by policy rows.
 *
 * It diffs the current state against the previous snapshot. A NEW tool that shows
 * up as global-allow (i.e. nobody classified it) fails the audit with exit 3 —
 * wire that into CI or a cron watchdog and you catch exposure drift the day it
 * happens, not months later.
 *
 * Inputs (JSON files — export these from your platform however you like):
 *   --tools    tools.json     ["tool_a", "tool_b", ...]           (required)
 *   --policies policies.json  [{"agent":"x","tool":"t","effect":"allow"|"deny"}]
 *   --gated    gated.json     ["tool_c", ...]                     (optional)
 *   --agents   agents.json    ["agent_x", ...]  enables the "agent with zero
 *              policy rows" check (a sign it was provisioned outside your
 *              deny-at-birth path). Optional.
 *   --allow-no-policy a,b     agents intentionally full-access (skip the check)
 *
 * Flags:
 *   --snapshot <path>  snapshot file (default: .tool-exposure-snapshot.json)
 *   --json             machine-readable output (CI)
 *   --no-write         don't persist the snapshot (dry run)
 *
 * Exit codes: 0 = clean; 3 = new unclassified global-allow tool(s) and/or
 * agent(s) with zero policy rows; 1 = error.
 */

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const readJson = (p, required = false) => {
  if (!p || !fs.existsSync(p)) {
    if (required) {
      console.error(`[agent-tool-audit] required input missing: ${p}`);
      process.exit(1);
    }
    return null;
  }
  return JSON.parse(fs.readFileSync(p, "utf-8"));
};

const JSON_OUT = flag("json");
const NO_WRITE = flag("no-write");
const SNAPSHOT_PATH = path.resolve(opt("snapshot", ".tool-exposure-snapshot.json"));

const tools = (readJson(opt("tools"), true) ?? []).slice().sort();
const policies = readJson(opt("policies")) ?? [];
const gated = new Set(readJson(opt("gated")) ?? []);
const agents = readJson(opt("agents"));
const allowNoPolicy = new Set(
  (opt("allow-no-policy", "") || "").split(",").map((s) => s.trim()).filter(Boolean)
);

const scopedSet = new Set(policies.map((r) => r.tool));
const isClassified = (t) => scopedSet.has(t) || gated.has(t);

const current = {
  generated_at: new Date().toISOString(),
  global_allow: tools.filter((t) => !isClassified(t)),
  scoped: tools.filter((t) => isClassified(t)),
  agents_without_policy: [],
};

if (Array.isArray(agents)) {
  const agentsWithPolicy = new Set(policies.map((r) => r.agent));
  current.agents_without_policy = agents
    .filter((a) => !agentsWithPolicy.has(a) && !allowNoPolicy.has(a))
    .sort();
}

let previous = null;
try {
  if (fs.existsSync(SNAPSHOT_PATH)) {
    previous = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf-8"));
  }
} catch {
  previous = null;
}

const prevKnown = new Set(previous ? [...previous.global_allow, ...previous.scoped] : []);
const newGlobalAllow = current.global_allow.filter((t) => !prevKnown.has(t));
const newScoped = current.scoped.filter((t) => !prevKnown.has(t));
const removed = previous
  ? [...previous.global_allow, ...previous.scoped].filter((t) => !tools.includes(t))
  : [];

const report = {
  snapshot_path: SNAPSHOT_PATH,
  had_previous: !!previous,
  previous_generated_at: previous?.generated_at ?? null,
  total_tools: tools.length,
  global_allow_count: current.global_allow.length,
  scoped_count: current.scoped.length,
  global_allow: current.global_allow,
  scoped: current.scoped,
  new_global_allow: newGlobalAllow,
  new_scoped: newScoped,
  removed,
  agents_without_policy: current.agents_without_policy,
};

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`\n=== Agent Tool Exposure Audit ===`);
  console.log(`Snapshot: ${SNAPSHOT_PATH} (previous: ${previous?.generated_at ?? "none"})`);
  console.log(
    `Total tools: ${report.total_tools} | global-allow: ${report.global_allow_count} | scoped/gated: ${report.scoped_count}`
  );
  console.log(`\nglobal-allow (born exposed to ALL agents):`);
  for (const t of current.global_allow) console.log(`  • ${t}`);
  console.log(`\nscoped/gated (classified):`);
  for (const t of current.scoped) console.log(`  ✓ ${t}`);
  if (newGlobalAllow.length) {
    console.log(`\n⚠️  NEW unclassified global-allow tool(s):`);
    for (const t of newGlobalAllow) console.log(`  ‼ ${t}`);
  }
  if (newScoped.length) console.log(`\nnew scoped: ${newScoped.join(", ")}`);
  if (removed.length) console.log(`\nremoved from registry: ${removed.join(", ")}`);
  if (current.agents_without_policy.length) {
    console.log(`\n⚠️  AGENT(S) WITH ZERO POLICY ROWS (provisioned outside deny-at-birth):`);
    for (const a of current.agents_without_policy) console.log(`  ‼ ${a}`);
  }
}

if (!NO_WRITE) {
  fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
  fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(current, null, 2));
  if (!JSON_OUT) console.log(`\nSnapshot updated: ${SNAPSHOT_PATH}`);
}

if (newGlobalAllow.length > 0 || current.agents_without_policy.length > 0) {
  if (!JSON_OUT) {
    const parts = [];
    if (newGlobalAllow.length) parts.push(`${newGlobalAllow.length} new global-allow tool(s)`);
    if (current.agents_without_policy.length)
      parts.push(`${current.agents_without_policy.length} agent(s) without policy`);
    console.log(`\nEXIT 3: ${parts.join(" + ")}.`);
  }
  process.exit(3);
}
