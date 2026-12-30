"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_AUTOMATIC_BACKUPS = 20;
let lastBackupTimestamp = 0;

function backupTimestamp() {
  lastBackupTimestamp = Math.max(Date.now(), lastBackupTimestamp + 1);
  return new Date(lastBackupTimestamp).toISOString().replace(/[:.]/g, "-");
}

async function pruneBackups(backupDirectory) {
  const backups = (await fs.readdir(backupDirectory))
    .filter(name => name.endsWith(".json"))
    .sort()
    .reverse();

  for (const name of backups.slice(MAX_AUTOMATIC_BACKUPS)) {
    await fs.unlink(path.join(backupDirectory, name));
  }
}

function isValidState(value) {
  return Boolean(
    value &&
    value.version === 1 &&
    ["income", "expenses", "dividends", "pension"].every(key => Array.isArray(value[key])) &&
    (!Object.hasOwn(value, "salary") || Array.isArray(value.salary)) &&
    value.settings &&
    typeof value.settings === "object" &&
    !Array.isArray(value.settings)
  );
}

function parseBackup(contents) {
  const parsed = JSON.parse(contents);
  const state = parsed.data || parsed;
  if (!isValidState(state)) {
    throw new Error("This file is not a supported accounts dashboard backup.");
  }
  if (!Array.isArray(state.salary)) state.salary = [];
  if (!Array.isArray(state.taxes)) state.taxes = [];
  delete state.priorYear;
  return state;
}

async function atomicWrite(filePath, contents) {
  const temporaryPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    const file = await fs.open(temporaryPath, "wx");
    try {
      await file.writeFile(contents, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await fs.rename(temporaryPath, filePath);
  } finally {
    await fs.rm(temporaryPath, { force: true });
  }
}

async function loadState(dataDirectory) {
  const dataPath = path.join(dataDirectory, "accounts.json");
  try {
    const contents = await fs.readFile(dataPath, "utf8");
    const state = JSON.parse(contents);
    if (!isValidState(state)) {
      throw new Error("The saved accounts file has an unexpected format.");
    }
    if (!Array.isArray(state.salary)) state.salary = [];
    if (!Array.isArray(state.taxes)) state.taxes = [];
    delete state.priorYear;
    return { state, recoveredFromBackup: null };
  } catch (error) {
    if (error.code === "ENOENT") return { state: null, recoveredFromBackup: null };

    const backupDirectory = path.join(dataDirectory, "Backups");
    let backups;
    try {
      backups = (await fs.readdir(backupDirectory))
        .filter(name => name.endsWith(".json"))
        .sort()
        .reverse();
    } catch (backupError) {
      if (backupError.code === "ENOENT") {
        throw new Error(`The accounts file could not be read (${error.message}), and no recovery folder exists.`);
      }
      throw backupError;
    }

    for (const name of backups) {
      try {
        const contents = await fs.readFile(path.join(backupDirectory, name), "utf8");
        return { state: parseBackup(contents), recoveredFromBackup: name };
      } catch {
        continue;
      }
    }
    throw new Error(`The accounts file could not be read (${error.message}), and no valid recovery copy was found.`);
  }
}

async function saveState(dataDirectory, state) {
  if (!isValidState(state)) {
    throw new Error("The dashboard data failed validation and was not saved.");
  }

  const dataPath = path.join(dataDirectory, "accounts.json");
  const backupDirectory = path.join(dataDirectory, "Backups");
  const normalizedState = {
    ...state,
    salary: Array.isArray(state.salary) ? state.salary : [],
    taxes: Array.isArray(state.taxes) ? state.taxes : []
  };
  const serialized = `${JSON.stringify(normalizedState, null, 2)}\n`;
  await fs.mkdir(backupDirectory, { recursive: true });

  let previousSerialized = "";
  try {
    previousSerialized = await fs.readFile(dataPath, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (previousSerialized) {
    let previousState;
    try {
      previousState = JSON.parse(previousSerialized);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (isValidState(previousState)) {
      if (JSON.stringify(previousState) === JSON.stringify(normalizedState)) {
        await pruneBackups(backupDirectory);
        return { saved: false, dataPath, backupDirectory };
      }
    } else {
      const damagedPath = path.join(backupDirectory, `accounts-unreadable-${backupTimestamp()}-${crypto.randomUUID()}.txt`);
      await atomicWrite(damagedPath, previousSerialized);
    }
  }

  const backupPath = path.join(backupDirectory, `accounts-${backupTimestamp()}-${crypto.randomUUID()}.json`);
  const backupPayload = JSON.stringify({
    app: "Locum",
    exportedAt: new Date().toISOString(),
    data: normalizedState
  }, null, 2) + "\n";

  await atomicWrite(backupPath, backupPayload);
  await atomicWrite(dataPath, serialized);
  await pruneBackups(backupDirectory);
  return { saved: true, dataPath, backupDirectory, backupPath };
}

async function storageInfo(dataDirectory) {
  const backupDirectory = path.join(dataDirectory, "Backups");
  let backups = [];
  try {
    backups = (await fs.readdir(backupDirectory))
      .filter(name => name.endsWith(".json"))
      .sort()
      .reverse();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return {
    dataDirectory,
    dataPath: path.join(dataDirectory, "accounts.json"),
    backupDirectory,
    backupCount: backups.length,
    latestBackup: backups[0] || null
  };
}

module.exports = { isValidState, parseBackup, loadState, saveState, storageInfo };
