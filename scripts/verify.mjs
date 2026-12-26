// Is this really a release of Cagatio? The page, compressed and closed to the internet, and maybe the app: signed with our key, of the version in the
// tag, and with this very page inside.
//   node scripts/verify.mjs FOLDER v0.2.0                             right or wrong
//   node scripts/verify.mjs FOLDER v0.2.0 --notes beta|production     and prints the text for the release
// For the app it needs unzip, Java and Google's build tools: ANDROID_BUILD_TOOLS, or ANDROID_HOME.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { privateIn } from "./check.mjs";

export const APK = "cagatio.apk";
export const PAGE = "cagatio.html";
const ID = "cat.cagatio.game";
const SIGNED_BY = "9178769d068271eed33dbd889f97a63243cc6aed9407dbec3e2e73aee025e0c4"; // the public fingerprint of the key
const LIMIT = 90e6;

const PARTS = [
  /^(AndroidManifest\.xml|classes\.dex|resources\.arsc|assets\/index\.html)$/,
  /^res\/mipmap-[\w-]+\/(back|front|icon)\.(png|xml)$/,
  /^META-INF\/(MANIFEST\.MF|CAGATIO\.(SF|RSA))$/,
];

/** Source code as it is written has comments and thousands of lines; compressed for players it has neither. */
export function isCompressed(page) {
  const scripts = [...page.matchAll(/<script>(.*?)<\/script>/gs)].map((m) => m[1].trim());
  return (
    scripts.length > 0 &&
    scripts.every((s) => s.split("\n").length <= 40 && !/^\s*(\/\/|\/\*)/m.test(s) && !/\/\*[\s\S]*?\*\//.test(s))
  );
}

export const isTag = (tag) => /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag);
export const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function tool(name) {
  let folder = process.env.ANDROID_BUILD_TOOLS;
  if (!folder && process.env.ANDROID_HOME) {
    const all = path.join(process.env.ANDROID_HOME, "build-tools");
    const newest = fs.readdirSync(all).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    folder = path.join(all, newest.at(-1));
  }
  if (!folder) throw new Error("set ANDROID_BUILD_TOOLS or ANDROID_HOME");
  return path.join(folder, name);
}

// The app: signed with our key, of this version, nothing strange in it, and with this very page inside
function verifyApp(apk, page, tag, need) {
  const env = { ...process.env };
  if (env.JAVA_HOME) env.PATH = `${path.join(env.JAVA_HOME, "bin")}${path.delimiter}${env.PATH}`;
  const run = (program, args) =>
    execFileSync(program, args, { env, maxBuffer: LIMIT * 2, stdio: ["ignore", "pipe", "pipe"] });
  const signers = [
    ...run(tool("apksigner"), ["verify", "--print-certs", apk])
      .toString()
      .matchAll(/certificate SHA-256 digest: (\w+)/g),
  ];
  need(signers.length === 1 && signers[0][1] === SIGNED_BY, "the app is not signed with our key");

  const about = run(tool("aapt2"), ["dump", "badging", apk]).toString();
  const [, id, build, version] =
    about.match(/^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m) ?? [];
  need(id === ID, `the app is ${id}, not ${ID}`);
  need(`v${version}` === tag, `the app is version ${version}, the release ${tag}`);
  need(!about.includes("application-debuggable"), "the app is a development build");
  need(!/uses-permission/.test(about), "the app asks for permissions");

  const parts = run("unzip", ["-Z1", apk]).toString().split("\n").filter(Boolean);
  const strange = parts.filter((f) => !PARTS.some((p) => p.test(f)));
  need(!strange.length, `the app holds files that do not belong there: ${strange.join(", ")}`);
  need(
    run("unzip", ["-p", apk, "assets/index.html"]).equals(page),
    "the page is not the one inside the app: build both together",
  );
  return +build;
}

/** build is null when there is no app in the folder. */
export function verify(folder, tag) {
  const wrong = [];
  const need = (right, text) => right || wrong.push(text);
  if (!isTag(tag)) throw new Error(`${tag} is not a version such as v0.2.0`);
  const there = fs.readdirSync(folder).sort();
  if (![PAGE, `${APK},${PAGE}`].includes(there.join()))
    throw new Error(`a release holds ${PAGE}, and ${APK} if there is an app, not: ${there.join(", ") || "nothing"}`);
  for (const f of there) need(fs.statSync(path.join(folder, f)).size < LIMIT, `${f} is too large`);

  const page = fs.readFileSync(path.join(folder, PAGE));
  const build = there.includes(APK) ? verifyApp(path.join(folder, APK), page, tag, need) : null;
  const code = page.toString("utf8").replace(/[A-Za-z0-9+/=]{200,}/g, ""); // without the pictures and the music
  need(/Content-Security-Policy" content="default-src 'none'/.test(code), "the page may reach the internet");
  need(isCompressed(code), "the page holds readable source code: comments or many short lines");
  for (const what of privateIn(code)) wrong.push(`the page holds what looks like ${what}`);
  if (wrong.length) throw new Error(wrong.join("\n"));
  return { version: tag.slice(1), build };
}

/** The text of a release. */
export function notes(folder, { version, build }, production) {
  const files = [build && APK, PAGE].filter(Boolean);
  return `${production ? "Cagatio" : "A test version of Cagatio"} ${version}. Play it: https://pylead.github.io/cagatio/${production ? "" : "beta/"}

${files.map((f) => `- \`${f}\` for ${f === APK ? "Android 8 or newer" : "the browser"}`).join("\n")}

<details><summary>Checksums (SHA-256)</summary>

\`\`\`
${files.map((f) => `${sha256(path.join(folder, f))}  ${f}`).join("\n")}
\`\`\`
${build ? `\nBuild: ${build}\n` : ""}</details>`;
}

if (process.argv[1] === import.meta.filename)
  try {
    const [, , folder, tag, option, kind] = process.argv;
    const found = verify(folder, tag);
    if (option === "--notes") console.log(notes(folder, found, kind === "production"));
    else console.log(`right: ${found.version}, ${found.build ? `with the app (${found.build})` : "only the page"}`);
  } catch (e) {
    console.error(`PROBLEM ${e.message}`);
    process.exit(1);
  }
