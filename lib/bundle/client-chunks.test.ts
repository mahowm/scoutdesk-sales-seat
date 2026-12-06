import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const FORBIDDEN = [
  "Barbour ABI",
  "Dealfront",
  "Leadfeeder",
  "Beauhurst",
  "Glenigan",
  "NewsAPI.ai",
  "admin_set_daily_intake_limit",
  "admin_set_match_strictness",
  "admin_set_draft_match_strictness",
  "admin_version_build_plan",
  "admin_seq_held_leads",
  "admin_sequence_queue",
  "admin_sequence_counts",
  "admin_approve_signup",
  "admin_reject_signup",
  "admin_disable_signup",
  "seq_step_runnability",
];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

function importsOf(source: string): string[] {
  const found: string[] = [];
  const pattern = /(?:from\s+|import\()\s*["']([^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) found.push(match[1]);
  return found;
}

function resolveImport(fromFile: string, spec: string): string | null {
  if (spec.startsWith("@/")) return path.join(root, spec.slice(2));
  if (spec.startsWith(".")) return path.resolve(path.dirname(fromFile), spec);
  return null;
}

function existing(file: string): string | null {
  const candidates = [file, `${file}.ts`, `${file}.tsx`, path.join(file, "index.ts"), path.join(file, "index.tsx")];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // try the next suffix
    }
  }
  return null;
}

test("desk client modules do not carry vendor names or admin rpc names", () => {
  const seeds = [
    ...walk(path.join(root, "app/(desk)")),
    ...walk(path.join(root, "app/signup")),
    path.join(root, "app/ready/page.tsx"),
    path.join(root, "app/layout.tsx"),
  ];
  const seen = new Set<string>();
  const clientFiles = new Set<string>();
  const queue: Array<{ file: string; inClient: boolean }> = seeds.map((file) => ({ file, inClient: false }));
  while (queue.length) {
    const item = queue.pop();
    if (!item) continue;
    const resolved = existing(item.file);
    if (!resolved || seen.has(`${resolved}:${item.inClient}`)) continue;
    if (resolved.includes(`${path.sep}app${path.sep}admin${path.sep}`)) continue;
    if (resolved.includes(`${path.sep}act-as${path.sep}`)) continue;
    seen.add(`${resolved}:${item.inClient}`);
    let source = "";
    try {
      source = readFileSync(resolved, "utf8");
    } catch {
      continue;
    }
    const client = item.inClient || /^\s*["']use client["']/.test(source);
    if (client) clientFiles.add(resolved);
    for (const spec of importsOf(source)) {
      const next = resolveImport(resolved, spec);
      if (next) queue.push({ file: next, inClient: client });
    }
  }
  const hits: string[] = [];
  for (const file of clientFiles) {
    const source = readFileSync(file, "utf8");
    for (const needle of FORBIDDEN) {
      if (source.includes(needle)) hits.push(`${path.relative(root, file)} contains ${needle}`);
    }
    if (/from\s+["']@\/lib\/scout\/vendor-redact["']/.test(source) || /from\s+["']@\/lib\/scout\/save-view["']/.test(source)) {
      hits.push(`${path.relative(root, file)} imports a server redaction module`);
    }
  }
  for (const file of clientFiles) {
    if (!file.endsWith(`${path.sep}vocabulary.ts`) && !file.endsWith(`${path.sep}pipeline-settings.ts`)) continue;
    const source = readFileSync(file, "utf8");
    if (/\b(apollo|lusha|hunter|brightdata)\b/.test(source)) {
      hits.push(`${path.relative(root, file)} names a provider`);
    }
  }
  assert.deepEqual(hits, []);
  const guard = [...clientFiles].find((file) => file.endsWith(`${path.sep}lib${path.sep}scout${path.sep}v2${path.sep}guard.ts`));
  if (guard) {
    const source = readFileSync(guard, "utf8");
    assert.equal(/lusha\|apollo|fullenrich/.test(source), false);
  }
});
