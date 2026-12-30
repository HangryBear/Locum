"use strict";

const crypto = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");

const root = path.resolve(__dirname, "..");
const semverPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parseVersion(version) {
  const match = semverPattern.exec(version);
  if (!match) throw new Error(`Invalid release version: ${version}`);
  return match.slice(1).map(Number);
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function writeJsonPreservingLineEndings(filePath, value, original) {
  const newline = original.includes("\r\n") ? "\r\n" : "\n";
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`.replace(/\n/g, newline));
}

function nextVersion(currentVersion, requested = "patch") {
  const parts = parseVersion(currentVersion);
  if (["major", "minor", "patch"].includes(requested)) {
    const index = ["major", "minor", "patch"].indexOf(requested);
    parts[index]++;
    for (let i = index + 1; i < parts.length; i++) parts[i] = 0;
    return parts.join(".");
  }

  parseVersion(requested);
  if (compareVersions(requested, currentVersion) <= 0) {
    throw new Error(`Release version ${requested} must be greater than current version ${currentVersion}.`);
  }
  return requested;
}

function updateProjectVersions(directory, version) {
  parseVersion(version);
  const packagePath = path.join(directory, "package.json");
  const lockPath = path.join(directory, "package-lock.json");
  const rendererPath = path.join(directory, "renderer.js");
  const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  const lockfile = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  const renderer = fs.readFileSync(rendererPath, "utf8");
  const rendererVersion = /const APP_VERSION = "([^"]+)";/g;
  const matches = [...renderer.matchAll(rendererVersion)];

  if (lockfile.packages?.[""]?.version !== packageJson.version || lockfile.version !== packageJson.version) {
    throw new Error("package.json and package-lock.json versions do not match.");
  }
  if (matches.length !== 1 || matches[0][1] !== packageJson.version) {
    throw new Error("renderer.js and package.json versions do not match, or the app version marker is missing.");
  }

  packageJson.version = version;
  lockfile.version = version;
  lockfile.packages[""].version = version;
  writeJsonPreservingLineEndings(packagePath, packageJson, fs.readFileSync(packagePath, "utf8"));
  writeJsonPreservingLineEndings(lockPath, lockfile, fs.readFileSync(lockPath, "utf8"));
  fs.writeFileSync(rendererPath, renderer.replace(rendererVersion, `const APP_VERSION = "${version}";`));
}

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
    ...options
  });
}

function runNpm(args) {
  if (!process.env.npm_execpath) {
    throw new Error("Run the release command through npm run release so npm can be invoked reliably on Windows.");
  }
  run(process.execPath, [process.env.npm_execpath, ...args]);
}

function capture(command, args) {
  return execFileSync(command, args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  }).trim();
}

function exists(command, args) {
  return spawnSync(command, args, { cwd: root, stdio: "ignore", windowsHide: true }).status === 0;
}

function usage() {
  console.log(`Usage: npm run release -- [patch|minor|major|X.Y.Z] [--yes]

Defaults to a patch version bump. The command tests and builds the Windows
installer, commits all current changes, pushes main, and publishes a GitHub
release with generated notes and the installer SHA-256.

Requires Windows, Git, GitHub CLI (gh) authenticated for this repository,
and main synchronized with origin/main. --yes skips the confirmation prompt.`);
}

function parseArguments(args) {
  let version = "patch";
  let hasVersion = false;
  let yes = false;

  for (const arg of args) {
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg === "--yes" || arg === "-y") {
      yes = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!hasVersion) {
      version = arg;
      hasVersion = true;
    } else {
      throw new Error("Specify only one version bump or explicit version.");
    }
  }
  return { version, yes, help: false };
}

async function confirmRelease(version) {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    const answer = await rl.question(`This will commit all changes, push main, and publish v${version}. Type "release" to continue: `);
    return answer.trim() === "release";
  } finally {
    rl.close();
  }
}

async function release(args) {
  if (process.platform !== "win32") throw new Error("Run the Windows release command on Windows to build the installer.");

  const options = parseArguments(args);
  if (options.help) {
    usage();
    return;
  }

  const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const version = nextVersion(packageJson.version, options.version);
  const tag = `v${version}`;
  const branch = capture("git", ["branch", "--show-current"]);
  if (branch !== "main") throw new Error(`Releases must be made from main (current branch: ${branch || "detached HEAD"}).`);
  if (!capture("git", ["remote", "get-url", "origin"])) throw new Error("The git remote named origin is not configured.");

  run("gh", ["auth", "status"]);
  run("git", ["fetch", "origin", "main", "--tags"]);
  if (capture("git", ["rev-parse", "HEAD"]) !== capture("git", ["rev-parse", "origin/main"])) {
    throw new Error("main is not synchronized with origin/main. Push or pull your changes, then retry.");
  }
  if (exists("git", ["show-ref", "--verify", "--quiet", `refs/tags/${tag}`])) {
    throw new Error(`Local tag ${tag} already exists.`);
  }

  const remoteTag = spawnSync("git", ["ls-remote", "--exit-code", "--tags", "origin", `refs/tags/${tag}`], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true
  });
  if (remoteTag.status === 0) throw new Error(`Remote tag ${tag} already exists.`);
  if (remoteTag.status !== 2) throw new Error(`Could not check whether remote tag ${tag} exists: ${remoteTag.stderr}`);

  const status = capture("git", ["status", "--short"]);
  console.log(`\nRelease: ${tag}\nBranch: main\n${status ? `Changes to be included:\n${status}` : "No source changes detected."}`);
  if (!options.yes && !(await confirmRelease(version))) {
    console.log("Release cancelled.");
    return;
  }

  run("git", ["config", "--local", "core.autocrlf", "false"]);
  updateProjectVersions(root, version);
  runNpm(["test"]);
  runNpm(["run", "package:win"]);

  const installer = path.join(root, "dist", `Locum-Setup-${version}.exe`);
  if (!fs.existsSync(installer)) throw new Error(`Expected Windows installer was not produced: ${installer}`);
  const hash = crypto.createHash("sha256").update(fs.readFileSync(installer)).digest("hex");

  run("git", ["add", "--all"]);
  run("git", [
    "commit", "-m", `Release ${tag}`,
    "-m", "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
  ]);
  run("git", ["push", "origin", "main"]);
  run("gh", [
    "release", "create", tag, installer,
    "--title", `Locum ${version}`,
    "--target", "main",
    "--generate-notes",
    "--notes", `\n### Windows installer\nThis installer is unsigned. SHA-256: \`${hash.toUpperCase()}\``
  ]);
  console.log(`\nPublished ${tag}: https://github.com/HangryBear/Locum/releases/tag/${tag}`);
}

if (require.main === module) {
  release(process.argv.slice(2)).catch(error => {
    console.error(`Release failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { nextVersion, updateProjectVersions, parseArguments };
