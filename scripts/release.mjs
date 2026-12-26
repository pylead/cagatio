// Prepares a release from finished files: a folder with one cagatio-VERSION.apk and the index.html built with it.
//   node scripts/release.mjs FOLDER                checks them and puts them into output/vVERSION/. Nothing leaves this computer
//   node scripts/release.mjs FOLDER --draft        and uploads them as a draft, which only the owner sees. Publishing is done by hand on GitHub
//   node scripts/release.mjs FOLDER --add-app      and adds the app to the version that is already public as a web version. Public at once
//   ... --production                               a real release instead of a test version; from 1.0.0 on
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./check.mjs";
import { APK, PAGE, notes, sha256, verify } from "./verify.mjs";

const REPO = "pylead/cagatio";
const production = process.argv.includes("--production"),
  draft = process.argv.includes("--draft"),
  add = process.argv.includes("--add-app"),
  from = process.argv.slice(2).find((a) => !a.startsWith("--"));
const run = (program, ...args) => execFileSync(program, args, { cwd: ROOT, encoding: "utf8" }).trim();
let out;
try {
  if (!from) throw new Error("say which folder holds the finished files");
  const apks = fs.readdirSync(from).filter((f) => /^cagatio-\d+\.\d+\.\d+\.apk$/.test(f));
  if (apks.length !== 1) throw new Error(`${apks.length} apks there; exactly one is needed`);
  const version = apks[0].slice("cagatio-".length, -".apk".length),
    tag = `v${version}`;
  if (production && version.startsWith("0.")) throw new Error("0.x is always a test version");
  out = path.join(ROOT, "output", tag);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(path.join(from, apks[0]), path.join(out, APK));
  fs.copyFileSync(path.join(from, "index.html"), path.join(out, PAGE));
  const found = verify(out, tag),
    { build } = found;
  console.log(`right: ${tag} (${build}), in output/${tag}/`);
  if (draft || add) {
    const releases = JSON.parse(run("gh", "api", `repos/${REPO}/releases?per_page=100`));
    const there = releases.find((r) => r.tag_name === tag && !r.draft);
    for (const r of releases.filter((r) => !r.draft && r.tag_name !== tag && r.assets.some((a) => a.name === APK))) {
      const other = +(r.body?.match(/^Build: (\d+)/m)?.[1] ?? 0),
        older = r.tag_name.localeCompare(tag, "en", { numeric: true }) < 0;
      if (older ? other >= build : other <= build)
        throw new Error(`build ${build} does not fit build ${other} of ${r.tag_name}: phones would refuse the update`);
    }
    if (add) {
      if (!there) throw new Error(`${tag} is not published yet; its web version comes first`);
      if (there.assets.some((a) => a.name === APK)) throw new Error(`${tag} has its app already; it is never replaced`);
      const page = there.assets.find((a) => a.name === PAGE);
      if (page?.digest !== `sha256:${sha256(path.join(out, PAGE))}`)
        throw new Error(`the page in this app is not the one published as ${tag}: build the app from the same commit`);
      run("gh", "release", "upload", tag, "-R", REPO, path.join(out, APK));
      run("gh", "release", "edit", tag, "-R", REPO, "--notes", notes(out, found, !there.prerelease)); // this also updates the website
      console.log(`The app is now public: ${there.html_url}`);
    } else {
      if (there)
        throw new Error(`${tag} is there already; a version is never replaced. To add the app to it: --add-app`);
      run("git", "fetch", "-q", "origin");
      const files = [path.join(out, APK), path.join(out, PAGE)],
        kind = ["--draft", ...(production ? [] : ["--prerelease"]), "--target", run("git", "rev-parse", "origin/main")],
        text = ["--title", `Cagatio ${version}`, "--notes", notes(out, found, production)];
      console.log(run("gh", "release", "create", tag, "-R", REPO, ...kind, ...text, ...files));
      console.log("A draft: nobody else sees it until you press Publish on GitHub.");
    }
  }
} catch (e) {
  console.error(`PROBLEM ${e.message}`);
  process.exit(1);
}
