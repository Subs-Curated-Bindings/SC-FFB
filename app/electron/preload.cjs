"use strict";
// The settings window's only way to the main process: read and save settings.json, pick the game folder, open the
// log, and listen for a joystick button.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ffb", {
  get: () => ipcRenderer.invoke("settings:get"),
  save: (values) => ipcRenderer.invoke("settings:save", values),
  pickGameDir: () => ipcRenderer.invoke("settings:pick-game-dir"),
  openLog: () => ipcRenderer.invoke("settings:open-log"),
  detectButton: () => ipcRenderer.invoke("settings:detect-button"),
});
