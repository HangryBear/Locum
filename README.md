# Locum

Simple Windows Electron-based bookkeeping software built for limited company locums and single-employee businesses operating anywhere in the world, in any currency.

## Features

* **Complete Financial Tracking:** Log upcoming work, clients, income, invoices (with payment status), expenses, salary, dividends, pension contributions, and tax payments around a customisable accounting year.
* **Insights & Analytics:** Compare year-on-year performance and view key business statistics at a glance.
* **Mileage Tracking:** Built-in logging for business travel.
* **Error Prevention:** Clean, intuitive UI paired with data-entry validation to prevent costly mistakes.
* **Data Ownership:** Robust backup, import, and export options to keep your records safe and portable.
* **Flexible Tax Support:** Automated tax estimates are currently supported for Scottish businesses operating in GBP. Selecting another region or currency disables automated estimates, while manual tax tracking and all other features remain fully functional.


## First use on Windows

1. Download the latest `Locum-Setup-<version>.exe` installer from the [GitHub Releases page](https://github.com/HangryBear/Locum/releases).
2. Run the installer and follow its prompts.
3. Launch **Locum** from the Windows Start menu or Desktop.
4. On first launch, import a JSON backup if you have one. If you skip the import, the app starts with an empty accounts file; you can import a backup later from **Settings & backups**. A demo data file **demo-data.json** is available for testing purposes.
5. Review all settings before you begin.

## Privacy and data storage

You retain and control all your data on your computer.

A fresh installation starts empty unless you choose to import a JSON backup. 

Your data is stored under `Documents\Locum` in the live `accounts.json` file with timestamped recovery copies kept in the `Backups` subfolder. Use **Open data folder** in Settings to access these files if required.

If `Documents\Locum` is synced to OneDrive or another cloud storage service then your files will be automatically backed up to the cloud. Do not edit the same synchronized account file from multiple computers at the same time to avoid file corruption.

Opening `Locum.html` in a browser enables a clearly marked testing mode. Keep `styles.css`, `tax.js`, `exports.js`, and `renderer.js` beside it; its data is saved only in that browser, may be cleared, and is separate from the installed app. Do not use real account records in browser testing; use the installed Windows app for normal accounts work.

When using the browser testing mode, choose **Load demo data** in the top banner to populate it with the synthetic records in `demo-data.json`. The browser must be able to access that file beside `Locum.html`.

Importing from a JSON file replaces the current records after creating a recovery copy.

Every desktop save writes a complete, timestamped JSON recovery copy before replacing the live file. The 20 newest automatic recovery copies are retained; older copies are deleted as new backups are created.

A backup file is automatically made every time a change is made. Unreadable-file recovery notes are kept separately from these JSON backups.

The `.ods` spreadsheet export creates an individual sheet for Income & invoices, Client summary, Expenses, Salary, Dividends, Pension, and Settings & backups. It includes all saved settings and backup details, but omits Overview and Tax. The JSON export includes the full account state, settings, and available backup metadata.

## Development and packaging

For development and packaging only, run these commands from the project folder:

```text
npm test
npm ci
npm start
npm run package:win
npm run release -- patch
```

`npm test` runs the Node.js test suite for storage, recovery, dashboard calculations, and exports. `npm start` runs the Electron desktop app for development; end users should install the Windows installer instead. `npm run package:win` builds a Windows installer into `dist`.

`npm run release -- patch` automates a production release from Windows: it increments the patch version (use `minor`, `major`, or an explicit higher `X.Y.Z` version as needed), runs tests, builds the installer, commits all current changes, pushes `main`, and publishes a GitHub release with generated notes and the installer SHA-256. Git, GitHub CLI (`gh`) authenticated for this repository, and an up-to-date `main` branch are required. The command shows the changes and asks for confirmation before changing versions or committing; pass `--yes` to skip the prompt. Review all local changes before confirming, since they will be included in the release commit.

New builds start without bundled account records. Existing installers in `release` predate the data-removal change and are not modified by source updates; rebuild an installer before distributing a new version. Build output, dependencies, and local account files should not be committed to the repository.

The displayed app version is defined in `renderer.js`; the npm version is in `package.json` and `package-lock.json`. Update the relevant version values together when preparing a release.

## Project files

- `Locum.html` — dashboard interface loaded inside the Electron application.
- `styles.css` — dashboard styling.
- `renderer.js` — dashboard state, navigation, and UI behavior.
- `tax.js` — tax estimates and tax workspace rendering.
- `exports.js` — JSON and OpenDocument spreadsheet exports.
- `main.js` — Electron window, desktop storage location, and application handlers.
- `preload.js` — restricted bridge between the dashboard and Electron.
- `file-store.js` — JSON validation, persistence, and recovery-copy handling.
- `file-store.test.js` — tests for desktop persistence and backup compatibility.
- `package.json` and `package-lock.json` — scripts, Electron dependencies, and Windows packaging configuration.