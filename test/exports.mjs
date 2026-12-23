import { test } from "node:test";
import assert from "node:assert";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

// Regression tests for https://github.com/johnhenry/letterpress/issues/6:
// the main barrel used to re-export `createFSRouter` from `fs-router.mjs`,
// which imports `node:fs`, `node:path`, and `theres-waldo` (which itself
// uses `node:url`) at module top level. That broke browser bundlers (e.g.
// Vite) for every consumer of the barrel, even ones who never touch
// `createFSRouter`, because those Node-only imports run at *import* time.
//
// These tests lock in the shape the fix depends on: the pure/browser-safe
// exports stay on the main barrel, `createFSRouter` moves to a dedicated
// `./fs` subpath, and both resolve correctly via the package's own name
// (self-reference), matching how an external consumer would import them.
// The actual "does this bundle for the browser" claim is verified
// separately with a real esbuild --platform=browser build (see PR
// description) since node:test can't drive a bundler.

test("Main barrel does not export createFSRouter", async () => {
  const barrel = await import("../index.mjs");
  assert.strictEqual(
    "createFSRouter" in barrel,
    false,
    "createFSRouter should not be re-exported from the main barrel " +
      "(it pulls in node:fs/node:path/theres-waldo at import time)"
  );
  // The rest of the barrel should still be there.
  for (const name of [
    "createRouter",
    "createRoute",
    "createRequest",
    "createResponse",
    "HTTPExpression",
  ]) {
    assert.strictEqual(
      typeof barrel[name],
      "function",
      `expected barrel to still export ${name}`
    );
  }
});

test("createFSRouter is exported from fs-router.mjs directly", async () => {
  const fsRouterModule = await import("../fs-router.mjs");
  assert.strictEqual(typeof fsRouterModule.createFSRouter, "function");
});

test("package.json exposes a ./fs subpath export for createFSRouter", async () => {
  const pkg = await import("../package.json", { with: { type: "json" } });
  const exportsMap = pkg.default.exports;
  assert.ok(exportsMap, "package.json should declare an exports map");
  // Both conditional blocks carry a `types` condition (see issue #9) in
  // addition to the `default` runtime target, so these are objects rather
  // than bare strings now.
  assert.strictEqual(exportsMap["./fs"].default, "./fs-router.mjs");
  assert.strictEqual(exportsMap["./fs"].types, "./fs.d.ts");
  assert.strictEqual(exportsMap["."].default, "./index.mjs");
  assert.strictEqual(exportsMap["."].types, "./types.d.ts");
});

test("@johnhenry/letterpress/fs resolves createFSRouter via self-reference", async () => {
  const fsSubpath = await import("@johnhenry/letterpress/fs");
  assert.strictEqual(typeof fsSubpath.createFSRouter, "function");
});

test("@johnhenry/letterpress (self-reference) does not carry createFSRouter", async () => {
  const barrel = await import("@johnhenry/letterpress");
  assert.strictEqual("createFSRouter" in barrel, false);
});

// Regression tests closing the leroute -> @johnhenry/letterpress migration
// gap: `createRewriter` existed in leroute (see rewrite.mjs's top-of-file
// comment and CHANGELOG.md) but was never carried over during the rename.
// It's exposed the same way createFSRouter is -- a dedicated subpath, not
// the main barrel -- for consistency with that existing precedent.

test("createRewriter is exported from rewrite.mjs directly", async () => {
  const rewriteModule = await import("../rewrite.mjs");
  assert.strictEqual(typeof rewriteModule.createRewriter, "function");
});

test("package.json exposes a ./rewrite subpath export for createRewriter", async () => {
  const pkg = await import("../package.json", { with: { type: "json" } });
  const exportsMap = pkg.default.exports;
  assert.strictEqual(exportsMap["./rewrite"].default, "./rewrite.mjs");
  assert.strictEqual(exportsMap["./rewrite"].types, "./rewrite.d.ts");
});

test("@johnhenry/letterpress/rewrite resolves createRewriter via self-reference", async () => {
  const rewriteSubpath = await import("@johnhenry/letterpress/rewrite");
  assert.strictEqual(typeof rewriteSubpath.createRewriter, "function");
});

test("@johnhenry/letterpress (self-reference) does not carry createRewriter", async () => {
  const barrel = await import("@johnhenry/letterpress");
  assert.strictEqual("createRewriter" in barrel, false);
});

test("package.json `files` publishes the runtime files and not the dev ones", async () => {
  const { stdout } = await promisify(execFile)(
    "npm",
    ["pack", "--dry-run", "--json"],
    { cwd: fileURLToPath(new URL("..", import.meta.url)) }
  );
  const [packed] = Object.values(JSON.parse(stdout));
  const files = packed.files.map((file) => file.path);
  for (const name of ["index.mjs", "fs-router.mjs", "rewrite.mjs", "types.d.ts", "fs.d.ts", "rewrite.d.ts", "utility/dynamic-run.mjs", "utility/parse-http-text.mjs", "README.md", "API.md", "license"]) {
    assert.ok(files.includes(name), `${name} should be published`);
  }
  assert.deepStrictEqual(
    files.filter((file) => /^(\.github|test|demo|app)\/|logo\.jpeg|AGENTS\.md|tsconfig/.test(file)),
    []
  );
});
