"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { isValidState, parseBackup, loadState, saveState, storageInfo } = require("./file-store");

function sampleState() {
  return {
    version: 1,
    settings: {
      currency: "GBP",
      country: "Scotland",
      taxInputs: {},
      companyName: "Example Company Ltd",
      companyNumber: "SC123456",
      accountingYearStartMonth: 8,
      accountingYearStartDay: 1
    },
    income: [{ id: "income-1", date: "2026-08-05", amount: 400 }],
    expenses: [],
    salary: [{ id: "salary-1", date: "2026-08-31", amount: 1500 }],
    dividends: [],
    pension: []
  };
}

async function withTempDirectory(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "locum-"));
  try {
    await run(directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test("loadState reports an empty data folder before the first saved state", async () => {
  await withTempDirectory(async directory => {
    assert.deepEqual(await loadState(directory), { state: null, recoveredFromBackup: null });
  });
});

test("each changed save writes the live file and a complete backup", async () => {
  await withTempDirectory(async directory => {
    const first = sampleState();
    const firstSave = await saveState(directory, first);
    assert.equal(firstSave.saved, true);
    assert.deepEqual((await loadState(directory)).state, { ...first, taxes: [] });

    const second = sampleState();
    second.settings.companyName = "Second Example Ltd";
    const secondSave = await saveState(directory, second);
    assert.equal(secondSave.saved, true);
    assert.notEqual(firstSave.backupPath, secondSave.backupPath);
    assert.deepEqual((await loadState(directory)).state, { ...second, taxes: [] });

    const info = await storageInfo(directory);
    assert.equal(info.backupCount, 2);
    const backups = await Promise.all(
      (await fs.readdir(info.backupDirectory)).map(async name =>
        JSON.parse(await fs.readFile(path.join(info.backupDirectory, name), "utf8"))
      )
    );
    assert.deepEqual(backups.map(item => item.data.settings.companyName).sort(), ["Example Company Ltd", "Second Example Ltd"]);
  });
});

test("unchanged data does not create a duplicate recovery copy", async () => {
  await withTempDirectory(async directory => {
    const state = sampleState();
    await saveState(directory, state);
    assert.equal((await saveState(directory, state)).saved, false);
    assert.equal((await storageInfo(directory)).backupCount, 1);
  });
});

test("backup parser accepts wrapped and plain dashboard JSON", () => {
  const state = sampleState();
  assert.deepEqual(parseBackup(JSON.stringify({ app: "Locum", data: state })), { ...state, taxes: [] });
  assert.deepEqual(parseBackup(JSON.stringify(state)), { ...state, taxes: [] });
  const legacy = { ...state };
  delete legacy.salary;
  assert.deepEqual(parseBackup(JSON.stringify(legacy)), { ...legacy, salary: [], taxes: [] });
  assert.equal(isValidState({ ...state, salary: null }), false);
  assert.equal(isValidState({ ...state, income: null }), false);
  assert.throws(() => parseBackup(JSON.stringify({ version: 99 })), /supported accounts dashboard backup/);
});

test("synthetic demo data covers each register from 2024 through 2026", async () => {
  const demo = parseBackup(await fs.readFile(path.join(__dirname, "demo-data.json"), "utf8"));
  for (const key of ["income", "expenses", "salary", "dividends", "pension", "taxes"]) {
    const years = new Set(demo[key].map(item => item.date.slice(0, 4)));
    for (const year of ["2024", "2025", "2026"]) {
      assert.ok(years.has(year), `${key} is missing demo records for ${year}`);
    }
  }
});

test("legacy version-1 JSON keeps existing records when settings fields are absent", async () => {
  await withTempDirectory(async directory => {
    const legacy = sampleState();
    delete legacy.salary;
    legacy.settings.target = 60000;
    delete legacy.settings.companyName;
    delete legacy.settings.companyNumber;
    delete legacy.settings.accountingYearStartMonth;
    delete legacy.settings.accountingYearStartDay;

    await fs.writeFile(path.join(directory, "accounts.json"), JSON.stringify(legacy), "utf8");
    const loadedLegacy = (await loadState(directory)).state;
    const upgraded = {
      ...loadedLegacy,
      settings: {
        ...loadedLegacy.settings,
        companyName: "",
        companyNumber: "",
        accountingYearStartMonth: 8,
        accountingYearStartDay: 1
      }
    };
    delete upgraded.settings.target;
    const save = await saveState(directory, upgraded);
    const loaded = (await loadState(directory)).state;
    const recoveryCopy = JSON.parse(await fs.readFile(save.backupPath, "utf8")).data;

    for (const key of ["income", "expenses", "salary", "dividends", "pension"]) {
      const expected = legacy[key] || [];
      assert.deepEqual(loaded[key], expected);
      assert.deepEqual(recoveryCopy[key], expected);
    }
    assert.equal(loaded.settings.companyName, "");
    assert.equal(loaded.settings.accountingYearStartMonth, 8);
    assert.equal(Object.hasOwn(loaded.settings, "target"), false);
    assert.equal(save.saved, true);
  });
});

test("the app source does not bundle account records", async () => {
  const dashboard = await fs.readFile(path.join(__dirname, "Locum.html"), "utf8");
  const initialState = dashboard.match(/^      const initialState = \{([\s\S]*?)^      \};/m);
  assert.ok(initialState);
  for (const key of ["income", "expenses", "salary", "dividends", "pension", "taxes"]) {
    assert.match(initialState[1], new RegExp(`${key}: \\[\\]`));
  }
  assert.doesNotMatch(dashboard, /HISTORICAL_IMPORT_GZIP|loadHistoricalImport/);
  assert.doesNotMatch(dashboard, /Annual income target|targetInput/);
});

test("the dashboard is unavailable outside Electron and has no browser storage fallback", async () => {
  const dashboard = await fs.readFile(path.join(__dirname, "Locum.html"), "utf8");
  assert.match(dashboard, /if \(!window\.accountsStorage\) return;/);
  assert.match(dashboard, /Install Locum for Windows/);
  assert.doesNotMatch(dashboard, /\blocalStorage\b/);
});

test("currency formatting and tax estimates follow the saved settings", async () => {
  const dashboard = await fs.readFile(path.join(__dirname, "Locum.html"), "utf8");
  const helperNames = ["currencySymbol", "money", "isScottishCountry", "canCalculateTaxEstimates"];
  const helperDeclarations = helperNames.map(name => {
    const start = dashboard.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `Missing ${name} helper`);
    const openingBrace = dashboard.indexOf("{", start);
    let depth = 0;
    for (let index = openingBrace; index < dashboard.length; index++) {
      if (dashboard[index] === "{") depth++;
      if (dashboard[index] === "}" && --depth === 0) {
        return dashboard.slice(start, index + 1);
      }
    }
    assert.fail(`Unclosed ${name} helper`);
  });

  const helpers = vm.runInNewContext(`
    let state = { settings: { currency: "GBP", country: "Scotland" } };
    ${helperDeclarations.join("\n")}
    ({
      canCalculateTaxEstimates,
      currencySymbol,
      money,
      setSettings(settings) { state.settings = settings; }
    })
  `);
  assert.equal(helpers.canCalculateTaxEstimates(), true);
  assert.match(helpers.money(1234.5), /£/);

  helpers.setSettings({ currency: "GBP", country: "England" });
  assert.equal(helpers.canCalculateTaxEstimates(), false);

  helpers.setSettings({ currency: "EUR", country: "Scotland" });
  assert.equal(helpers.canCalculateTaxEstimates(), false);
  assert.equal(helpers.currencySymbol(), "€");
  assert.match(helpers.money(1234.5), /€/);
});

test("invalid state is not written", async () => {
  await withTempDirectory(async directory => {
    await assert.rejects(saveState(directory, { version: 1 }), /failed validation/);
    assert.equal((await loadState(directory)).state, null);
    assert.equal((await storageInfo(directory)).backupCount, 0);
  });
});

test("a corrupt live file is recovered from the newest valid snapshot", async () => {
  await withTempDirectory(async directory => {
    const state = sampleState();
    const saved = await saveState(directory, state);
    await fs.writeFile(saved.dataPath, "{not valid json", "utf8");

    const recovered = await loadState(directory);
    assert.deepEqual(recovered.state, { ...state, taxes: [] });
    assert.ok(recovered.recoveredFromBackup);

    const repaired = await saveState(directory, recovered.state);
    assert.equal(repaired.saved, true);
    assert.deepEqual((await loadState(directory)).state, { ...state, taxes: [] });
    assert.ok((await fs.readdir(path.join(directory, "Backups"))).some(name => name.endsWith(".txt")));
  });
});
