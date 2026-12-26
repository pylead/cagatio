// The rules themselves: node --test scripts/test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ROOT, allowed, anonymous, check, pictureProblem, privateIn } from "./check.mjs";
import { choose, start } from "./site.mjs";
import { isCompressed, isTag, notes, verify } from "./verify.mjs";

const ignored = (files) =>
  spawnSync("git", ["check-ignore", "--no-index", "--stdin"], { cwd: ROOT, input: files.join("\n"), encoding: "utf8" })
    .stdout.split("\n")
    .filter(Boolean);

test("neither git nor the check takes the game, its source, secrets or anything else, in any folder", () => {
  const names =
    `cagatio.apk cagatio.html cagatio-1.0.0.apk x.aab index.htm game.js style.css x.ts x.java x.py x.pyc x.rs x.so x.exe x.zip x.mp3 x.webp x.svg x.gif x.json package.json version.json
    .env .env.local .npmrc x.jks x.keystore x.key x.pem x.p12 id_rsa passwords.txt token.txt credentials.json x.log .DS_Store .idea/x.xml node_modules/x/index.js output/x _site/index.html CLAUDE.md CLAUDE.local.md SKILL.md .claude/settings.json main.mjs player.mjs build.yml design.md x.map x.patch x.diff x.orig x.bak`.split(
      /\s+/,
    );
  const files = [
    "",
    "site/",
    "docs/",
    "docs/images/",
    "scripts/",
    ".github/",
    ".github/workflows/",
    ".claude/skills/release/",
    "web/",
    "android/",
    "src/",
  ].flatMap((d) => names.map((n) => d + n));
  const shut = new Set(ignored(files));
  assert.deepEqual(
    files.filter((f) => !shut.has(f)),
    [],
  );
  assert.deepEqual(files.filter(allowed), []);
});

test("git and the check take what belongs here, and nothing here is wrong now", () => {
  const files = [
    "README.md",
    "LICENSE",
    ".gitignore",
    "docs/index.md",
    "docs/images/1_coast.jpg",
    "docs/images/qr.png",
    "site/index.html",
    "scripts/check.mjs",
    ".github/workflows/checks.yml",
    ".githooks/pre-commit",
  ];
  assert.deepEqual(ignored(files), []);
  assert.deepEqual(
    files.filter((f) => !allowed(f)),
    [],
  );
  assert.deepEqual(check(), []);
});

test("private things are noticed", () => {
  assert.deepEqual(privateIn(["/home", "somebody", "x"].join("/")), ["a path of somebody's computer"]);
  assert.deepEqual(privateIn(["somebody", "mail.com"].join("@")), ["an e-mail address"]);
  assert.deepEqual(privateIn("ghp_" + "a1".repeat(18)), ["a GitHub token"]);
  assert.deepEqual(privateIn("uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1"), []);
  assert.equal(anonymous(["1+a", "users.noreply.github.com"].join("@")), true);
  assert.equal(anonymous(["a", "mail.com"].join("@")), false);
});

test("pictures with hidden notes are refused", () => {
  const jpg = fs.readFileSync(path.join(ROOT, "docs/images/1_coast.jpg"));
  const png = fs.readFileSync(path.join(ROOT, "docs/images/qr.png"));
  assert.equal(pictureProblem("a.jpg", jpg), null);
  assert.equal(pictureProblem("a.png", png), null);
  const exif = Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 4, 1, 2]), jpg.subarray(2)]);
  assert.match(pictureProblem("a.jpg", exif), /hidden/);
  const note = Buffer.concat([
    png.subarray(0, 33),
    Buffer.from([0, 0, 0, 1]),
    Buffer.from("tEXtx1234"),
    png.subarray(33),
  ]);
  assert.match(pictureProblem("a.png", note), /hidden/);
  assert.match(pictureProblem("a.png", jpg), /not a PNG/);
});

test("the website shows the newest production release, and the newest of all under /beta/", () => {
  const r = (tag, test, apk = null, draft = false) => ({ tag, test, apk, draft });
  const tags = (all) => Object.values(choose(all)).map(({ page, app }) => `${page?.tag ?? "-"} ${app?.tag ?? "-"}`);
  assert.deepEqual(tags([]), ["- -", "- -"]);
  assert.deepEqual(tags([r("v0.9.0", true), r("v0.10.0", true)]), ["v0.10.0 -", "v0.10.0 -"]);
  // the app of an older version stays there until a newer one has an app too
  assert.deepEqual(tags([r("v0.9.0", true, "x"), r("v0.10.0", true)]), ["v0.10.0 v0.9.0", "v0.10.0 v0.9.0"]);
  // a test app is never offered beside a production version
  assert.deepEqual(tags([r("v1.0.0", false), r("v1.1.0", true, "x")]), ["v1.0.0 -", "v1.1.0 v1.1.0"]);
  assert.deepEqual(tags([r("v1.0.0", false, "x"), r("v2.0.0", false, "x", true), r("latest", false)]), [
    "v1.0.0 v1.0.0",
    "v1.0.0 v1.0.0",
  ]);
  assert.deepEqual(tags([r("v0.3.0", false), r("v1.0.0", false), r("v1.0.1", true)]), ["v1.0.0 -", "v1.0.1 -"]);
  for (const tag of ["v1.0.0", "v0.10.2"]) assert.ok(isTag(tag));
  for (const tag of ["1.0.0", "v1.0", "v01.0.0", "v1.0.0-beta", "../v1.0.0"]) assert.ok(!isTag(tag));
});

test("the start page is filled in completely, with an Android button only when there is an app", () => {
  const template = fs.readFileSync(path.join(ROOT, "site/index.html"), "utf8");
  const page = { tag: "v0.2.0", test: true, apk: null },
    app = { tag: "v0.1.0", test: true, apk: "https://example.org/a.apk" },
    beta = { up: "../", name: "Cagatio (beta)" };
  const both = start(template, { page, app }, beta),
    web = start(template, { page, app: null }, beta);
  assert.ok(!both.includes("{{") && both.includes("Version 0.2.0") && both.includes('data-kind="test"'));
  assert.ok(both.includes("Android app 0.1.0") && both.includes('href="https://example.org/a.apk"'));
  assert.ok(both.includes('data-android="yes"') && web.includes('data-android="no"'));
  assert.ok(start(template, { page: null, app: null }, beta).includes('data-kind="none"'));
});

test("a release without an app is checked too", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cagatio-test-"));
  const write = (code, policy = "default-src 'none'") =>
    fs.writeFileSync(
      path.join(folder, "cagatio.html"),
      `<meta http-equiv="Content-Security-Policy" content="${policy}"><script>${code}</script>`,
    );
  try {
    assert.throws(() => verify(folder, "v0.2.0"), /nothing/);
    write("a=1");
    assert.deepEqual(verify(folder, "v0.2.0"), { version: "0.2.0", build: null });
    const text = notes(folder, verify(folder, "v0.2.0"), false);
    assert.ok(/^A test version/.test(text) && text.includes("/beta/") && !/apk|Build:/.test(text));
    write("// source\na=1");
    assert.throws(() => verify(folder, "v0.2.0"), /readable source/);
    write("a=1", "default-src *");
    assert.throws(() => verify(folder, "v0.2.0"), /reach the internet/);
    write("a=1");
    fs.writeFileSync(path.join(folder, "source.zip"), "x");
    assert.throws(() => verify(folder, "v0.2.0"), /source\.zip/);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("readable source code is noticed", () => {
  const page = (code) => `<script>\n"use strict";a=1;\n</script><script>\n${code}</script>`;
  assert.equal(isCompressed(page('"use strict";const a=1;function b(c){return c+a}')), true);
  assert.equal(isCompressed(page("// how he walks\nconst a=1;")), false);
  assert.equal(isCompressed(page("const a=1;/* how he walks */")), false);
  assert.equal(isCompressed(page("walk();\n".repeat(100))), false);
  assert.equal(isCompressed("<p>no code</p>"), false);
});
