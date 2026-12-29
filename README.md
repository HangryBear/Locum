# Locum Accounts Dashboard

A local accounts dashboard for a limited company locum. It runs exclusively as a Windows desktop app using Electron. The HTML file is an internal application resource and is not a browser-based alternative.

## Features

- Record income, invoices, expenses, dividends, pension contributions, and tax payments.
- Review records and totals by the configurable accounting year.
- Enter a paid date for an invoice and apply that date to other income entries with the same invoice number.
- Set the company name, company number, accounting-year start date, country, and currency in Settings. These settings are included in JSON backups and ODS exports.
- Choose a display currency (default GBP). Currency formatting is used throughout the app and in spreadsheet exports; changing it does not convert existing amounts.
- Tax estimates currently require a Scottish business and GBP. Choosing another country or currency disables tax calculations; manual tax tracking and all other features continue to work.
- Export registers to an OpenDocument Spreadsheet (`.ods`) for easy sharing with your accountant or manual cross-checking of figures. ODS files are reports only; they cannot be imported.
- Track driving mileage to help record mileage expenses or simply monitor car usage. Routes are checked manually; the app does not retrieve or calculate them automatically.
- Import and restore JSON backups, with automatic recovery copies for desktop data.

## Privacy and where data is stored

The project source and new builds contain no seeded account records. A fresh installation starts empty unless you choose to import a JSON backup. Company and financial details entered into the app are user data; they are not embedded in the application source.

In the desktop app, the live `accounts.json` file is saved under `Documents\Locum`, with timestamped recovery copies in its `Backups` subfolder. Each changed save creates a complete recovery copy; old copies are not automatically deleted. Use **Open data folder** in Settings to access these files.

The desktop app does not use a database or upload account files to an app service. If Windows redirects Documents to OneDrive, those files may be synchronized by OneDrive. Do not edit the same synchronized account file from multiple computers at the same time.

Google Maps opens in an external browser only when you request a route. Do not enter confidential information into external services unless you are comfortable with their own privacy policies.

Opening `Locum.html` directly does not load the dashboard; it displays a message directing the user to install the Windows app.

## First use on Windows

1. Download the latest `Locum-Accounts-Setup-<version>.exe` installer from the [GitHub Releases page](https://github.com/HangryBear/Locum/releases).
2. Run the installer and follow its prompts.
3. Launch **Locum Accounts** from the Windows Start menu.
4. On first launch, import a JSON backup if you have one. If you skip the import, the app starts with an empty accounts file; you can import a backup later from **Settings & backups**.
5. Review your records, company details, and accounting-year settings before relying on reports.

If you previously used a browser-based version, export a JSON backup from that version before switching; the installed app does not read browser local storage.

## Backups, imports, and compatibility

Use **Open data folder** in Settings to copy `accounts.json` to a separate safe location. Use **Import / restore JSON backup** to load a compatible JSON file; restoring replaces the current records after creating a recovery copy.

Existing version-1 JSON files and recovery copies remain supported. Older files without newer company or accounting-period settings keep their financial records; missing settings receive defaults. The obsolete annual income target is ignored and removed when the dashboard loads or restores a backup. ODS exports are not a data migration or backup format.

Every desktop save writes a complete, timestamped JSON recovery copy before replacing the live file. Writes use temporary files and atomic replacement. If the live file cannot be read, the app attempts recovery from the newest valid copy and reports the result. If no valid recovery copy is available, import a known-good JSON backup; the app does not intentionally overwrite an unreadable accounts file before the restore can be saved.

Recovery copies are retained indefinitely. Check free disk space periodically and copy important backups to a separate safe location.

## Accounting and mileage workflow

### Company and accounting period

In **Settings & backups**, enter the company name and number and set the month and day on which the accounting year starts. The selected accounting period controls the records included in period views. These company details and the period settings are saved with the JSON data and included in the ODS Company sheet. ODS exports are designed to make it easy to share registers with your accountant or manually cross-check the dashboard figures; they do not update the app's data.

### Currency and country

Choose a currency and enter the business country in Settings. The defaults are GBP (£) and Scotland. Currency formatting is applied to monetary figures and ODS exports, and the selected currency and country are saved in the JSON data and ODS Company sheet. Changing currency changes the displayed/exported currency label only; it does not convert stored amounts.

Tax calculations currently require a Scottish business using GBP. Choosing another country or currency disables personal and company tax estimates, with an explanation in the Tax workspace. The manual tax register and all non-tax features remain available.

### Income and invoices

Record work dates, amounts, client details, and invoice numbers in the income register. When a paid date is entered for an invoice, it is applied to income entries carrying the same invoice number, rather than requiring the same date to be entered on each matching row.

### Client mileage

Enter the home address in Settings. For each client, enter the place-of-work address and use **Open driving route in Google Maps** to check the route. Enter the one-way mileage displayed by Maps. The dashboard stores and reports the return distance, remembers routes by exact client name, and applies a saved route to matching existing and future work entries. Use the mileage records to support mileage-expense records where appropriate, or simply to track how much you drive for work. Client mileage is included in the income export.

Route distances are entered by the user; the dashboard does not fetch route data or estimate mileage automatically.

## Development and packaging

For development and packaging only, run these commands from the project folder:

```text
npm test
npm ci
npm start
npm run package:win
```

`npm test` runs the Node.js test suite for backup parsing, state validation, persistence, and recovery behavior. `npm start` runs the Electron desktop app for development; end users should install the Windows installer instead. `npm run package:win` builds a Windows installer into `dist`.

New builds start without bundled account records. Existing installers in `release` predate the data-removal change and are not modified by source updates; rebuild an installer before distributing a new version. Build output, dependencies, and local account files should not be committed to the repository.

The displayed app version is defined in `Locum.html`; the npm version is in `package.json` and `package-lock.json`. Update the relevant version values together when preparing a release.

## Project files

- `Locum.html` — dashboard interface loaded inside the Electron application.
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
