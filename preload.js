"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("accountsStorage", Object.freeze({
  load: () => ipcRenderer.invoke("accounts:load"),
  save: state => ipcRenderer.invoke("accounts:save", state),
  importBackup: () => ipcRenderer.invoke("accounts:import-backup"),
  getInfo: () => ipcRenderer.invoke("accounts:storage-info"),
  openFolder: () => ipcRenderer.invoke("accounts:open-folder")
}));
