// Looks for secrets with gitleaks: in one fixed version, taken from its GitHub release and used only if its checksum is right.
//   node scripts/gitleaks.mjs            all commits of the repository, old ones too
//   node scripts/gitleaks.mjs --staged   what is about to be committed (the commit hook)
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const VERSION = "8.30.1";
const SHA256 = {
  linux_x64: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
  linux_arm64: "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080",
  darwin_x64: "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709",
  darwin_arm64: "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5",
};

async function program() {
  const system = `${process.platform}_${process.arch}`;
  const folder = path.join(os.homedir(), ".cache", "cagatio", `gitleaks-${VERSION}`);
  const file = path.join(folder, "gitleaks");
  if (fs.existsSync(file)) return file;
  if (!SHA256[system]) throw new Error(`no gitleaks for ${system} is set up in scripts/gitleaks.mjs`);
  const url = `https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/gitleaks_${VERSION}_${system}.tar.gz`;
  const answer = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!answer.ok) throw new Error(`gitleaks could not be fetched: ${answer.status}`);
  const packed = Buffer.from(await answer.arrayBuffer());
  if (createHash("sha256").update(packed).digest("hex") !== SHA256[system])
    throw new Error("the fetched gitleaks has a wrong checksum and was not used");
  fs.mkdirSync(folder, { recursive: true });
  const work = fs.mkdtempSync(path.join(folder, "new-"));
  try {
    execFileSync("tar", ["-xzf", "-", "-C", work, "gitleaks"], { input: packed });
    fs.renameSync(path.join(work, "gitleaks"), file); // only a whole file ever stands there
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  return file;
}

try {
  const what = process.argv.includes("--staged") ? ["--staged"] : ["--log-opts=--all"];
  const run = spawnSync(await program(), ["git", ".", "--redact", "--no-banner", "--log-level=warn", ...what], {
    stdio: "inherit",
  });
  if (run.error) throw run.error;
  if (run.status) console.error("gitleaks: there may be a secret above. Nothing was let through.");
  else console.log("gitleaks: no secrets found");
  process.exit(run.status ?? 1);
} catch (e) {
  console.error(`gitleaks: ${e.message}`);
  process.exit(1);
}
