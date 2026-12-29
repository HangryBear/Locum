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

Opening `Locum.html` directly does not load the dashboard; it displays a message directing the user to install the Windows app. This is to avoid data corruption and to ensure security, since the html version would save your data in the web browser.

Importing from a JSON file replaces the current records after creating a recovery copy.

Every desktop save writes a complete, timestamped JSON recovery copy before replacing the live file. 

A backup file is automatically made every time a change is made.

There is an option to manually export to spreadsheet (in `.ods` format, compatible with Excel) for easy sharing with your accountant or manual cross-checking of figures.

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