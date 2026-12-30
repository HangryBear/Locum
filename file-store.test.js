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
      accountingYearStartDay: 1,
      homeAddress: "1 Example Street",
      clientRoutes: { "example client": { workplaceAddress: "Example Clinic", oneWayMiles: 12.5 } },
      taxInputs: { "2026-27": { salary: 18000, personalPension: 1200 } }
    },
    income: [{ id: "income-1", date: "2026-08-05", amount: 400 }],
    expenses: [],
    salary: [{ id: "salary-1", date: "2026-08-31", amount: 1500 }],
    dividends: [],
    pension: []
  };
}

function functionSource(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing ${name} function`);
  const openingBrace = source.indexOf("{", start);
  let depth = 0;
  for (let index = openingBrace; index < source.length; index++) {
    if (source[index] === "{") depth++;
    if (source[index] === "}" && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`Unclosed ${name} function`);
}

function createExportModule(source, context) {
  const sandbox = { ...context, window: {} };
  vm.runInNewContext(source, sandbox);
  return sandbox.window.LocumExports.createExportModule({
    getState: () => context.state,
    getCurrentYear: () => context.currentYear,
    yearBounds: context.yearBounds,
    withinYear: context.withinYear,
    isFutureWork: context.isFutureWork,
    currencySymbol: context.currencySymbol,
    getDesktopStorageInfo: () => context.desktopStorageInfo,
    isBrowserTest: context.isBrowserTest,
    showToast: context.showToast,
    esc: context.esc,
    odsSheet: context.odsSheet,
    zipStored: context.zipStored
  });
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
    assert.deepEqual(backups[0].data.settings.clientRoutes, second.settings.clientRoutes);
    assert.deepEqual(backups[0].data.settings.taxInputs, second.settings.taxInputs);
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

test("saves retain only the 20 newest automatic backups", async () => {
  await withTempDirectory(async directory => {
    const backupDirectory = path.join(directory, "Backups");
    await fs.mkdir(backupDirectory, { recursive: true });
    const recoveryNote = path.join(backupDirectory, "accounts-unreadable-older.txt");
    await fs.writeFile(recoveryNote, "kept separately from automatic JSON backups", "utf8");

    for (let index = 0; index < 25; index++) {
      const state = sampleState();
      state.settings.companyName = `Synthetic Company ${String(index).padStart(2, "0")}`;
      await saveState(directory, state);
    }

    const backups = (await fs.readdir(backupDirectory)).filter(name => name.endsWith(".json")).sort();
    assert.equal(backups.length, 20);
    const companies = await Promise.all(backups.map(async name => {
      const backup = JSON.parse(await fs.readFile(path.join(backupDirectory, name), "utf8"));
      return backup.data.settings.companyName;
    }));
    assert.deepEqual(companies, Array.from({ length: 20 }, (_, index) =>
      `Synthetic Company ${String(index + 5).padStart(2, "0")}`
    ));
    assert.equal(await fs.readFile(recoveryNote, "utf8"), "kept separately from automatic JSON backups");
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

test("synthetic demo data has multiple records per month in every register from 2024 through 2026", async () => {
  const contents = JSON.parse(await fs.readFile(path.join(__dirname, "demo-data.json"), "utf8"));
  const demo = parseBackup(JSON.stringify(contents));
  for (const key of ["income", "expenses", "salary", "dividends", "pension", "taxes"]) {
    const countsByMonth = new Map();
    for (const item of demo[key]) {
      const month = item.date.slice(0, 7);
      countsByMonth.set(month, (countsByMonth.get(month) || 0) + 1);
    }
    for (let year = 2024; year <= 2026; year++) {
      for (let month = 1; month <= 12; month++) {
        const monthKey = `${year}-${String(month).padStart(2, "0")}`;
        assert.ok(countsByMonth.get(monthKey) >= 2, `${key} has fewer than two demo records for ${monthKey}`);
      }
    }
  }
  const exportedMonth = contents.exportedAt.slice(0, 7);
  const exportYear = Number(exportedMonth.slice(0, 4));
  const exportMonth = Number(exportedMonth.slice(5, 7));
  for (let offset = 1; offset <= 3; offset++) {
    const futureDate = new Date(Date.UTC(exportYear, exportMonth - 1 + offset, 1));
    const monthKey = `${futureDate.getUTCFullYear()}-${String(futureDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const futureEntries = demo.income.filter(item => item.date.startsWith(monthKey) && item.date > contents.exportedAt.slice(0, 10));
    assert.ok(
      futureEntries.length >= 2,
      `income has fewer than two future work entries for ${monthKey}`
    );
    assert.ok(futureEntries.every(item => !item.sent && !item.paid), `${monthKey} future work should not be invoiced or paid yet`);
  }
  assert.ok(demo.income.every(item => item.date > contents.exportedAt.slice(0, 10) || !item.paid || item.paid <= contents.exportedAt.slice(0, 10)));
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
  const renderer = await fs.readFile(path.join(__dirname, "renderer.js"), "utf8");
  const initialState = renderer.match(/^      const initialState = \{([\s\S]*?)^      \};/m);
  assert.ok(initialState);
  for (const key of ["income", "expenses", "salary", "dividends", "pension", "taxes"]) {
    assert.match(initialState[1], new RegExp(`${key}: \\[\\]`));
  }
  assert.doesNotMatch(renderer, /HISTORICAL_IMPORT_GZIP|loadHistoricalImport/);
  assert.doesNotMatch(renderer, /Annual income target|targetInput/);
});

test("the dashboard exposes a warning-marked browser testing mode with separate local persistence", async () => {
  const dashboard = await fs.readFile(path.join(__dirname, "Locum.html"), "utf8");
  const renderer = await fs.readFile(path.join(__dirname, "renderer.js"), "utf8");
  const styles = await fs.readFile(path.join(__dirname, "styles.css"), "utf8");
  assert.match(dashboard, /classList\.add\(window\.accountsStorage \? "electron-app" : "browser-test"\)/);
  assert.match(dashboard, /<link rel="stylesheet" href="styles\.css">/);
  assert.match(dashboard, /<script src="tax\.js"><\/script>\s*<script src="exports\.js"><\/script>\s*<script src="renderer\.js"><\/script>/);
  assert.match(dashboard, /Browser testing only:[\s\S]*Do not use real account records here/);
  assert.match(renderer, /const isBrowserTest = !window\.accountsStorage;/);
  assert.match(renderer, /localStorage\.getItem\(BROWSER_STATE_KEY\)/);
  assert.match(renderer, /localStorage\.setItem\(BROWSER_STATE_KEY, serialized\)/);
  assert.match(await fs.readFile(path.join(__dirname, "exports.js"), "utf8"), /function exportJsonBackupFile\(\)/);
  assert.match(dashboard, /<aside id="browserWarning"[^>]*>[\s\S]*<button class="button primary" id="loadDemoData" type="button">Load demo data<\/button>/);
  assert.match(styles, /html\.browser-test #loadDemoData \{ display: inline-flex; \}/);
  assert.match(styles, /#loadDemoData \{ display: none; \}/);
  assert.match(renderer, /fetch\(new URL\("demo-data\.json", window\.location\.href\)\)/);
  assert.match(renderer, /loadDemoDataButton && isBrowserTest/);
  assert.doesNotMatch(renderer, /if \(!window\.accountsStorage\) return;/);
});

test("Electron packages every extracted dashboard asset", async () => {
  const packageJson = JSON.parse(await fs.readFile(path.join(__dirname, "package.json"), "utf8"));
  for (const file of ["styles.css", "renderer.js", "tax.js", "exports.js"]) {
    assert.ok(packageJson.build.files.includes(file), `${file} is missing from Electron build.files`);
  }
});

test("ODS export contains one sheet per requested workspace and all settings and backup details", async () => {
  const exportSource = await fs.readFile(path.join(__dirname, "exports.js"), "utf8");
  const sheets = [];
  const context = {
    state: sampleState(),
    currentYear: "2026-27",
    isBrowserTest: false,
    desktopStorageInfo: { dataDirectory: "Documents\\Locum", backupCount: 7, latestBackup: "accounts-latest.json" },
    yearBounds: () => ["2026-08-01", "2027-07-31"],
    currencySymbol: () => "£",
    withinYear: date => date >= "2026-08-01" && date <= "2027-07-31",
    isFutureWork: item => item.date > "2026-12-30",
    odsSheet: (name, rows) => {
      sheets.push({ name, rows });
      return "";
    },
    zipStored: () => ({}),
    esc: value => String(value),
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
    setTimeout() {},
    showToast() {}
  };
  createExportModule(exportSource, context).exportWorkbook();

  const exportedSheets = JSON.parse(JSON.stringify(sheets));
  assert.deepEqual(exportedSheets.map(sheet => sheet.name), [
    "Income & invoices", "Client summary", "Expenses", "Salary", "Dividends", "Pension", "Settings & backups"
  ]);
  const settingsRows = exportedSheets.find(sheet => sheet.name === "Settings & backups").rows;
  assert.deepEqual(settingsRows.find(([key]) => key === "clientRoutes")[1], JSON.stringify(context.state.settings.clientRoutes));
  assert.deepEqual(settingsRows.find(([key]) => key === "taxInputs")[1], JSON.stringify(context.state.settings.taxInputs));
  assert.equal(settingsRows.find(([key]) => key === "Backup storage")[1], "Documents\\Locum");
  assert.equal(settingsRows.find(([key]) => key === "Automatic recovery copies")[1], 7);
  assert.equal(settingsRows.find(([key]) => key === "Latest recovery copy")[1], "accounts-latest.json");
});

test("JSON export includes the full saved state and backup metadata", async () => {
  const exportSource = await fs.readFile(path.join(__dirname, "exports.js"), "utf8");
  let exported;
  class CapturedBlob {
    constructor(parts) { this.parts = parts; }
  }
  const context = {
    state: sampleState(),
    desktopStorageInfo: { dataDirectory: "Documents\\Locum", backupCount: 4, latestBackup: "accounts-latest.json" },
    currentYear: "2026-27",
    Blob: CapturedBlob,
    URL: {
      createObjectURL: blob => {
        exported = JSON.parse(blob.parts[0]);
        return "blob:test";
      },
      revokeObjectURL() {}
    },
    document: { createElement: () => ({ click() {} }) },
    setTimeout() {},
    showToast() {}
  };
  createExportModule(exportSource, context).exportJsonBackupFile();
  assert.equal(exported.app, "Locum");
  assert.deepEqual(exported.data.settings, context.state.settings);
  assert.deepEqual(exported.backups, {
    dataDirectory: "Documents\\Locum",
    count: 4,
    latest: "accounts-latest.json"
  });
});

test("currency formatting and tax estimates follow the saved settings", async () => {
  const renderer = await fs.readFile(path.join(__dirname, "renderer.js"), "utf8");
  const helperNames = ["currencySymbol", "money", "isScottishCountry", "canCalculateTaxEstimates"];
  const helperDeclarations = helperNames.map(name => {
    const start = renderer.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `Missing ${name} helper`);
    const openingBrace = renderer.indexOf("{", start);
    let depth = 0;
    for (let index = openingBrace; index < renderer.length; index++) {
      if (renderer[index] === "{") depth++;
      if (renderer[index] === "}" && --depth === 0) {
        return renderer.slice(start, index + 1);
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

test("tax module estimates use the current state and expose editable assumptions", async () => {
  const source = await fs.readFile(path.join(__dirname, "tax.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox);
  const state = {
    settings: { taxInputs: { "2026-27": { salary: 18000, personalPension: 0 } } },
    dividends: [],
    income: [],
    expenses: [],
    pension: []
  };
  const tax = sandbox.window.LocumTax.createTaxModule({
    getState: () => state,
    yearBounds: () => ["2026-08-01", "2027-07-31"],
    localDate: () => "2026-12-30",
    currencySymbol: () => "£",
    money: value => `£${value}`,
    dateText: value => value,
    currentAccountingYear: () => "2026-27",
    taxYearForAccountingYear: () => "2026-27",
    getCurrentYear: () => "2026-27",
    canCalculateTaxEstimates: () => true,
    taxCalculationNotice: () => "",
    esc: value => String(value)
  });

  const estimate = JSON.parse(JSON.stringify(tax.estimatePersonalTax("2026-27")));
  const { employeeNi, ...personalEstimate } = estimate;
  assert.deepEqual(personalEstimate, {
    salary: 18000,
    pensionIncome: 0,
    dividends: 0,
    incomeTax: 1046.33,
    payeTax: 1046.33,
    dividendTax: 0,
    totalTax: 1046.33
  });
  assert.ok(Math.abs(employeeNi - 434.4) < 1e-9);
  assert.deepEqual(JSON.parse(JSON.stringify(tax.taxInput("2025-26"))), { salary: 0, personalPension: 0 });
  const markup = tax.renderTaxEstimates("2026-27");
  assert.match(markup, /Company Corporation Tax estimate/);
  assert.match(markup, /Your personal tax estimate/);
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
