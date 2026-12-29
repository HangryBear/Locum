# Locum Accounts Dashboard

A local accounts dashboard for a limited company locum. It runs as a Windows desktop app using Electron, and the main dashboard is also available as a standalone HTML page.

## Features

- Record income, invoices, expenses, dividends, pension contributions, and tax payments.
- Review records and totals by the configurable accounting year.
- Enter a paid date for an invoice and apply that date to other income entries with the same invoice number.
- Set the company name, company number, and accounting-year start date in Settings. Company details are included in JSON backups and ODS exports.
- Export registers to an OpenDocument Spreadsheet (`.ods`) from Settings & backups. ODS files are reports only; they cannot be imported.
- Keep client work mileage using manually checked driving routes. The app opens Google Maps when requested; it does not retrieve or calculate routes automatically.
- Import and restore JSON backups, with automatic recovery copies for desktop data.

## Privacy and where data is stored

The project source and new builds contain no seeded account records. A fresh installation starts empty unless you choose to import a JSON backup. Company and financial details entered into the app are user data; they are not embedded in the application source.

In the desktop app, the live `accounts.json` file is saved under `Documents\Locum`, with timestamped recovery copies in its `Backups` subfolder. Each changed save creates a complete recovery copy; old copies are not automatically deleted. Use **Open data folder** in Settings to access these files.

The desktop app does not use a database or upload account files to an app service. If Windows redirects Documents to OneDrive, those files may be synchronized by OneDrive. Do not edit the same synchronized account file from multiple computers at the same time.

When the HTML page is used directly in a browser, records are saved in that browser's local storage. Browser storage and desktop JSON files are separate; transfer records between them with a JSON backup. Spreadsheet exports are downloaded to the location chosen by the browser.

Google Maps opens in an external browser only when you request a route. Do not enter confidential information into external services unless you are comfortable with their own privacy policies.

## First use

1. Install Node.js 22 LTS and open a terminal in this project folder.
2. Run `npm ci` to install the locked project dependencies.
3. Run `npm start` to open the desktop app.
4. On first launch, import a JSON backup if you have one. If you skip the import, the dashboard starts empty; you can import a backup later from **Settings & backups**.
5. Review your records, company details, and accounting-year settings before relying on reports.

Importing a backup into the desktop app does not remove or change the browser's local-storage copy.

## Backups, imports, and compatibility

Use **Settings & backups → Download backup (.json)** to save a portable copy, and **Import / restore JSON backup** to restore one. Restoring replaces the current records in the selected storage location. The desktop app creates a recovery copy of the current data before a restore.

Existing version-1 JSON files and recovery copies remain supported. Older files without newer company or accounting-period settings keep their financial records; missing settings receive defaults. The obsolete annual income target is ignored and removed when the dashboard loads or restores a backup. ODS exports are not a data migration or backup format.

When upgrading an existing desktop installation, move the contents of its previous data folder into `Documents\Locum` before launching the updated app. Keep `accounts.json` and the `Backups` folder together.

Every desktop save writes a complete, timestamped JSON recovery copy before replacing the live file. Writes use temporary files and atomic replacement. If the live file cannot be read, the app attempts recovery from the newest valid copy and reports the result. If no valid recovery copy is available, import a known-good JSON backup; the app does not intentionally overwrite an unreadable accounts file before the restore can be saved.

Recovery copies are retained indefinitely. Check free disk space periodically and copy important backups to a separate safe location.

## Accounting and mileage workflow

### Company and accounting period

In **Settings & backups**, enter the company name and number and set the month and day on which the accounting year starts. The selected accounting period controls the records included in period views. These company details and the period settings are saved with the JSON data and included in the ODS Company sheet.

### Income and invoices

Record work dates, amounts, client details, and invoice numbers in the income register. When a paid date is entered for an invoice, it is applied to income entries carrying the same invoice number, rather than requiring the same date to be entered on each matching row.

### Client mileage

Enter the home address in Settings. For each client, enter the place-of-work address and use **Open driving route in Google Maps** to check the route. Enter the one-way mileage displayed by Maps. The dashboard stores and reports the return distance, remembers routes by exact client name, and applies a saved route to matching existing and future work entries. Client mileage is included in the income export.

Route distances are entered by the user; the dashboard does not fetch route data or estimate mileage automatically.

## Development and packaging

Run the available checks and commands from the project folder:

```text
npm test
npm start
npm run package:win
```

`npm test` runs the Node.js test suite for backup parsing, state validation, persistence, and recovery behavior. `npm start` runs the Electron desktop app. `npm run package:win` builds a Windows installer into `dist`.

New builds start without bundled account records. Existing installers in `release` predate the data-removal change and are not modified by source updates; rebuild an installer before distributing a new version. Build output, dependencies, and local account files should not be committed to the repository.

The displayed app version is defined in `Locum-Accounts-Dashboard.html`; the npm version is in `package.json` and `package-lock.json`. Update the relevant version values together when preparing a release.

## Project files

- `Locum-Accounts-Dashboard.html` — dashboard interface and standalone browser version.
- `main.js` — Electron window, desktop storage location, and application handlers.
- `preload.js` — restricted bridge between the dashboard and Electron.
- `file-store.js` — JSON validation, persistence, and recovery-copy handling.
- `file-store.test.js` — tests for desktop persistence and backup compatibility.
- `package.json` and `package-lock.json` — scripts, Electron dependencies, and Windows packaging configuration.

## Known limitations

- The desktop app is designed for local use, not simultaneous multi-user editing.
- OneDrive synchronization is not a database and cannot safely merge concurrent edits.
- Mileage route lookup requires the user to check Google Maps and enter the distance.
- ODS is an export format only. JSON is the supported import and restore format.
