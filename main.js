"use strict";

const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs/promises");
const { isValidState, parseBackup, loadState, saveState, storageInfo } = require("./file-store");

let mainWindow;
let writeQueue = Promise.resolve();
let pendingWrites = 0;
let waitingToQuit = false;

function dataDirectory() {
  if (!app.isPackaged && process.env.NODE_ENV === "test" && process.env.ABERVISION_TEST_DATA_DIR) {
    return path.resolve(process.env.ABERVISION_TEST_DATA_DIR);
  }
  return path.join(app.getPath("documents"), "Abervision Accounts");
}

function assertTrustedFrame(event) {
  if (!mainWindow || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error("This request did not come from the dashboard window.");
  }
}

function queueSave(state) {
  const operation = writeQueue.then(() => saveState(dataDirectory(), state));
  pendingWrites++;
  const completed = operation.finally(() => {
    pendingWrites--;
    if (waitingToQuit && pendingWrites === 0) app.quit();
  });
  writeQueue = completed.catch(() => {});
  return completed;
}

function registerHandlers() {
  ipcMain.handle("accounts:load", async event => {
    assertTrustedFrame(event);
    const directory = dataDirectory();
    const loaded = await loadState(directory);
    return { ...loaded, info: await storageInfo(directory) };
  });

  ipcMain.handle("accounts:save", async (event, state) => {
    assertTrustedFrame(event);
    if (!isValidState(state)) throw new Error("The dashboard data failed validation and was not saved.");
    const result = await queueSave(state);
    return { ...result, info: await storageInfo(dataDirectory()) };
  });

  ipcMain.handle("accounts:import-backup", async event => {
    assertTrustedFrame(event);
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Import existing accounts backup",
      defaultPath: app.getPath("documents"),
      properties: ["openFile"],
      filters: [{ name: "Dashboard JSON backup", extensions: ["json"] }]
    });
    if (result.canceled || result.filePaths.length === 0) return null;

    const contents = await fs.readFile(result.filePaths[0], "utf8");
    return parseBackup(contents);
  });

  ipcMain.handle("accounts:storage-info", async event => {
    assertTrustedFrame(event);
    return storageInfo(dataDirectory());
  });

  ipcMain.handle("accounts:open-folder", async event => {
    assertTrustedFrame(event);
    const directory = dataDirectory();
    await fs.mkdir(directory, { recursive: true });
    const error = await shell.openPath(directory);
    if (error) throw new Error(`Could not open the data folder: ${error}`);
    return true;
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 640,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const dashboardUrl = pathToFileURL(path.join(__dirname, "Locum-Accounts-Dashboard.html")).href;
    if (url !== dashboardUrl) {
      event.preventDefault();
    }
  });
  await mainWindow.loadFile(path.join(__dirname, "Locum-Accounts-Dashboard.html"));
}

app.whenReady().then(async () => {
  registerHandlers();
  await createWindow();
  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0) await createWindow();
  });
}).catch(error => {
  dialog.showErrorBox("Abervision Accounts could not start", error.message);
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", event => {
  if (pendingWrites > 0) {
    waitingToQuit = true;
    event.preventDefault();
  }
});
