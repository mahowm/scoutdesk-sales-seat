import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function resolveAlias(spec: string): string | null {
  const base = path.join(root, spec.slice(2));
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`, path.join(base, "index.ts"), path.join(base, "index.tsx")];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // try the next suffix
    }
  }
  return null;
}

test("the background function loads under plain Node without a server-only stub", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "scout-bg-"));
  const outfile = path.join(dir, "scout-turn-background.cjs");
  try {
    await esbuild.build({
      entryPoints: [path.join(root, "netlify/functions/scout-turn-background.ts")],
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node22",
      outfile,
      logLevel: "silent",
      plugins: [{
        name: "at-alias",
        setup(build) {
          build.onResolve({ filter: /^@\// }, (args) => {
            const resolved = resolveAlias(args.path);
            if (!resolved) return null;
            return { path: resolved };
          });
        },
      }],
    });
    const bundled = await readFile(outfile, "utf8");
    assert.equal(bundled.includes("server-only"), false);
    assert.equal(bundled.includes("This module cannot be imported from a Client Component module"), false);
    const env = { ...process.env };
    delete env.NODE_OPTIONS;
    const outcome = await new Promise<{ code: number | null; err: string }>((resolve) => {
      const child = spawn(process.execPath, ["-e", `require(${JSON.stringify(outfile)})`], { env });
      let err = "";
      child.stderr.on("data", (chunk) => {
        err += String(chunk);
      });
      child.on("close", (code) => resolve({ code, err }));
    });
    assert.equal(outcome.err.includes("server-only"), false, outcome.err);
    assert.equal(outcome.code, 0, outcome.err);
  } finally {
    if (existsSync(dir)) await rm(dir, { recursive: true, force: true });
  }
});
