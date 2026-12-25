// Everything here is public at once. Only the named files, nothing private in them, no dead links, no private e-mail address.
//   node scripts/check.mjs             the files, and the address that the next commit would show
//   node scripts/check.mjs --commits   the files, and the addresses in all commits (GitHub)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..");
const ALLOWED = [
  /^(\.editorconfig|\.gitattributes|\.gitignore|\.gitleaks\.toml|LICENSE|README\.md)$/,
  /^\.githooks\/pre-commit$/,
  /^\.github\/(dependabot\.yml|pull_request_template\.md|workflows\/(checks|release|website)\.yml)$/,
  /^docs\/(animals|controls|index|lands)\.md$/,
  /^docs\/images\/[a-z0-9_]+\.(jpg|png)$/,
  /^scripts\/(check|gitleaks|release|site|test|verify)\.mjs$/,
  /^site\/index\.html$/,
];
const PRIVATE = {
  "a private key": /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  "a GitHub token": /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{20,})/,
  "an AWS key": /\bAKIA[0-9A-Z]{16}\b/,
  "a Google key": /\bAIza[0-9A-Za-z_-]{35}\b/,
  "an API key": /\bsk-[A-Za-z0-9_-]{20,}/,
  "a path of somebody's computer": /(?:\/(?:home|Users)\/[a-z][\w.-]+\/|[A-Z]:\\Users\\)/i,
  "an e-mail address": /\b[\w.+-]+@(?!example\.|users\.noreply\.github\.com|v?\d)[\w-]+\.[a-z]{2,}\b/i,
};
export const allowed = (file) => ALLOWED.some((a) => a.test(file));
export const privateIn = (text) => Object.keys(PRIVATE).filter((what) => PRIVATE[what].test(text));
export const anonymous = (address) => /@users\.noreply\.github\.com$|^noreply@github\.com$/.test(address);

// What a picture really is, and whether it tells where and with what it was made
export function pictureProblem(name, data) {
  if (name.endsWith(".png")) {
    if (data.readUInt32BE(0) !== 0x89504e47) return "is not a PNG";
    for (let at = 8; at + 8 < data.length; at += 12 + data.readUInt32BE(at))
      if (["eXIf", "tEXt", "iTXt", "zTXt"].includes(data.toString("latin1", at + 4, at + 8)))
        return "has hidden notes in it";
    return null;
  }
  if (data.readUInt16BE(0) !== 0xffd8) return "is not a JPEG";
  for (
    let at = 2;
    at + 4 < data.length && data[at] === 0xff && data[at + 1] !== 0xda;
    at += 2 + data.readUInt16BE(at + 2)
  )
    if ([0xe1, 0xed, 0xfe].includes(data[at + 1])) return "has hidden notes in it";
  return null;
}

export function check(root = ROOT) {
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" });
  const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0");
  const wrong = [];
  for (const f of new Set(files.filter(Boolean))) {
    const full = path.join(root, f);
    if (!fs.existsSync(full)) continue;
    if (!allowed(f)) wrong.push(`${f}: does not belong here`);
    if (!fs.lstatSync(full).isFile()) {
      wrong.push(`${f}: is not a plain file`);
      continue;
    }
    const data = fs.readFileSync(full);
    if (/\.(jpg|png)$/.test(f)) {
      const problem = pictureProblem(f, data);
      if (problem) wrong.push(`${f}: ${problem}`);
      if (data.length > 1e6) wrong.push(`${f}: larger than 1 MB`);
      continue;
    }
    if (data.length > 1e5) wrong.push(`${f}: larger than 100 KB; the game belongs to a release, not into git`);
    const text = data.toString("utf8");
    for (const what of privateIn(text)) wrong.push(`${f}: looks like ${what}`);
    if (f.endsWith(".md"))
      for (const [, link] of text.matchAll(/(?:\]\(|(?:src|href)=")([^)"#\s]+)/g))
        if (!/^(https:|mailto:)/.test(link) && !fs.existsSync(path.join(path.dirname(full), link)))
          wrong.push(`${f}: dead link ${link}`);
  }
  return wrong;
}

if (process.argv[1] === import.meta.filename) {
  const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" });
  const wrong = check();
  const addresses = process.argv.includes("--commits")
    ? git("log", "--format=%ae%n%ce").split("\n").filter(Boolean)
    : ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"].map((v) => git("var", v).match(/<(.*)>/)[1]);
  if (!addresses.every(anonymous))
    wrong.push("a commit would show a private e-mail address: git config user.email ID+NAME@users.noreply.github.com");
  for (const w of wrong) console.error("PROBLEM", w);
  console.log(wrong.length ? `${wrong.length} problems` : "check: nothing wrong");
  process.exit(wrong.length ? 1 : 0);
}
