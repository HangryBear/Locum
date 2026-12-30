"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { nextVersion, updateProjectVersions, parseArguments } = require("./release");

test("release version bump supports patch, minor, major, and explicit versions", () => {
  assert.equal(nextVersion("1.3.1"), "1.3.2");
  assert.equal(nextVersion("1.3.1", "minor"), "1.4.0");
  assert.equal(nextVersion("1.3.1", "major"), "2.0.0");
  assert.equal(nextVersion("1.3.1", "1.5.0"), "1.5.0");
  assert.throws(() => nextVersion("1.3.1", "1.3.1"), /must be greater/);
  assert.throws(() => nextVersion("1.3.1", "next"), /Invalid release version/);
});

test("release command arguments default to patch and accept --yes", () => {
  assert.deepEqual(parseArguments([]), { version: "patch", yes: false, help: false });
  assert.deepEqual(parseArguments(["minor", "--yes"]), { version: "minor", yes: true, help: false });
  assert.throws(() => parseArguments(["patch", "minor"]), /only one/);
});

test("version update keeps package, lockfile, and dashboard markers in sync", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "locum-release-"));
  try {
    fs.writeFileSync(path.join(directory, "package.json"), `${JSON.stringify({ version: "1.3.1" }, null, 2)}\r\n`);
    fs.writeFileSync(path.join(directory, "package-lock.json"), `${JSON.stringify({
      version: "1.3.1",
      packages: { "": { version: "1.3.1" } }
    }, null, 2)}\r\n`);
    fs.writeFileSync(path.join(directory, "renderer.js"), 'const APP_VERSION = "1.3.1";');

    updateProjectVersions(directory, "1.3.2");

    const packageText = fs.readFileSync(path.join(directory, "package.json"), "utf8");
    const lockText = fs.readFileSync(path.join(directory, "package-lock.json"), "utf8");
    assert.equal(JSON.parse(packageText).version, "1.3.2");
    assert.ok(!packageText.replace(/\r\n/g, "").includes("\n"));
    const lockfile = JSON.parse(lockText);
    assert.equal(lockfile.version, "1.3.2");
    assert.equal(lockfile.packages[""].version, "1.3.2");
    assert.ok(!lockText.replace(/\r\n/g, "").includes("\n"));
    assert.match(fs.readFileSync(path.join(directory, "renderer.js"), "utf8"), /APP_VERSION = "1\.3\.2"/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("version update rejects mismatched project versions", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "locum-release-"));
  try {
    fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ version: "1.3.1" }));
    fs.writeFileSync(path.join(directory, "package-lock.json"), JSON.stringify({
      version: "1.3.0",
      packages: { "": { version: "1.3.0" } }
    }));
    fs.writeFileSync(path.join(directory, "renderer.js"), 'const APP_VERSION = "1.3.1";');
    assert.throws(() => updateProjectVersions(directory, "1.3.2"), /versions do not match/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
