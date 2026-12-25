// Prepares a release from finished files: a folder with one cagatio-VERSION.apk and the index.html built with it.
//   node scripts/release.mjs FOLDER                checks them and puts them into output/vVERSION/. Nothing leaves this computer
//   node scripts/release.mjs FOLDER --draft        and uploads them as a draft, which only the owner sees. Publishing is done by hand on GitHub
//   ... --production                               a real release instead of a test version; from 1.0.0 on
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./check.mjs";
import { APK, PAGE, sha256, verify } from "./verify.mjs";

const REPO = "pylead/cagatio";
const production = process.argv.includes("--production"),
  draft = process.argv.includes("--draft"),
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
  const { build } = verify(out, tag);
  const notes = `${production ? "Cagatio" : "A test version of Cagatio"} ${version}. Play it or get the app: https://pylead.github.io/cagatio/${production ? "" : "beta/"}

- \`${APK}\` for Android 8 or newer
- \`${PAGE}\` for the browser

<details><summary>Checksums (SHA-256)</summary>

\`\`\`
${sha256(path.join(out, APK))}  ${APK}
${sha256(path.join(out, PAGE))}  ${PAGE}
\`\`\`

Build: ${build}
</details>`;
  console.log(`right: ${tag} (${build}), in output/${tag}/`);
  if (draft) {
    if (run("git", "branch", "--show-current") !== "main") throw new Error("releases are made from main");
    if (run("git", "status", "--porcelain")) throw new Error("there are changes that are not committed");
    run("git", "fetch", "-q", "origin");
    const head = run("git", "rev-parse", "HEAD");
    if (head !== run("git", "rev-parse", "origin/main")) throw new Error("main here is not main on GitHub");
    for (const r of JSON.parse(run("gh", "api", `repos/${REPO}/releases?per_page=100`))) {
      if (r.tag_name === tag) throw new Error(`${tag} is there already; a version is never replaced`);
      const before = +(r.body?.match(/^Build: (\d+)/m)?.[1] ?? 0);
      if (before >= build)
        throw new Error(`build ${build} must be higher than ${before} of ${r.tag_name}, or phones refuse it`);
    }
    const kind = production ? [] : ["--prerelease"];
    const files = [path.join(out, APK), path.join(out, PAGE)];
    console.log(
      run(
        "gh",
        "release",
        "create",
        tag,
        "-R",
        REPO,
        "--draft",
        ...kind,
        "--target",
        head,
        "--title",
        `Cagatio ${version}`,
        "--notes",
        notes,
        ...files,
      ),
    );
    console.log("A draft: nobody else sees it until you press Publish on GitHub.");
  }
} catch (e) {
  console.error(`PROBLEM ${e.message}`);
  process.exit(1);
}
