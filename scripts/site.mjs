// Makes the website from the releases: / shows the newest production release, /beta/ the newest of all. Before the first production release both show the test version.
//   node scripts/site.mjs                          from GitHub (the workflow)
//   node scripts/site.mjs --local FOLDER v0.2.0    from files on this computer, to look at it
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./check.mjs";
import { APK, PAGE, isTag, verify } from "./verify.mjs";

const REPO = "pylead/cagatio";
const higher = (a, b) => b.tag.localeCompare(a.tag, "en", { numeric: true });

export function choose(releases) {
  const all = releases.filter((r) => !r.draft && isTag(r.tag)).sort(higher);
  const real = all.find((r) => !r.test);
  return { main: real ?? all[0] ?? null, beta: all[0] ?? null };
}

export function start(template, release, { up, name }) {
  const parts = { version: "", apk: "#", kind: "none", up, name };
  if (release)
    Object.assign(parts, { version: release.tag.slice(1), apk: release.apk, kind: release.test ? "test" : "real" });
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in parts)) throw new Error(`site/index.html asks for ${key}`);
    return String(parts[key]).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  });
}

async function fromGitHub() {
  const headers = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
  const get = async (url, more = {}) => {
    const answer = await fetch(url, { headers: { ...headers, ...more }, signal: AbortSignal.timeout(120_000) });
    if (!answer.ok) throw new Error(`GitHub answers ${answer.status}`);
    return answer;
  };
  const list = await (await get(`https://api.github.com/repos/${REPO}/releases?per_page=100`)).json();
  return list.map((r) => ({
    tag: r.tag_name,
    draft: r.draft,
    test: r.prerelease,
    apk: `https://github.com/${REPO}/releases/download/${r.tag_name}/${APK}`,
    async load(folder) {
      for (const a of r.assets)
        fs.writeFileSync(
          path.join(folder, path.basename(a.name)),
          Buffer.from(await (await get(a.url, { accept: "application/octet-stream" })).arrayBuffer()),
        );
    },
  }));
}

function local(folder, tag) {
  const load = async (to) =>
    fs.readdirSync(folder).forEach((f) => fs.copyFileSync(path.join(folder, f), path.join(to, f)));
  return [{ tag, draft: false, test: tag.startsWith("v0."), apk: "#", load }];
}

if (process.argv[1] === import.meta.filename) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "cagatio-site-")),
    out = path.join(ROOT, "_site");
  try {
    const at = process.argv.indexOf("--local");
    const { main, beta } = choose(at > 0 ? local(process.argv[at + 1], process.argv[at + 2]) : await fromGitHub());
    const pages = {};
    for (const r of new Set([main, beta].filter(Boolean))) {
      const folder = path.join(work, r.tag);
      fs.mkdirSync(folder);
      await r.load(folder);
      verify(folder, r.tag);
      pages[r.tag] = path.join(folder, PAGE);
    }
    const template = fs.readFileSync(path.join(ROOT, "site", "index.html"), "utf8");
    fs.rmSync(out, { recursive: true, force: true });
    for (const [release, folder, up, name] of [
      [main, out, "", "Cagatio"],
      [beta, path.join(out, "beta"), "../", "Cagatio (beta)"],
    ]) {
      fs.mkdirSync(path.join(folder, "play"), { recursive: true });
      fs.writeFileSync(path.join(folder, "index.html"), start(template, release, { up, name }));
      if (release) fs.copyFileSync(pages[release.tag], path.join(folder, "play", "index.html"));
    }
    fs.cpSync(path.join(ROOT, "docs", "images"), path.join(out, "images"), { recursive: true });
    console.log(`site: / ${main?.tag ?? "nothing yet"}, /beta/ ${beta?.tag ?? "nothing yet"}`);
  } catch (e) {
    console.error(`PROBLEM ${e.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
