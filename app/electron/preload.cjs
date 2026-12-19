"use strict";
// The settings window's only way to the main process: read and save settings.json, pick the game folder, open the
// log, listen for a joystick button, and learn and read the flight inputs (pitch, thrust, brake, boost).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ffb", {
  get: () => ipcRenderer.invoke("settings:get"),
  save: (values) => ipcRenderer.invoke("settings:save", values),
  pickGameDir: () => ipcRenderer.invoke("settings:pick-game-dir"),
  openLog: () => ipcRenderer.invoke("settings:open-log"),
  detectButton: () => ipcRenderer.invoke("settings:detect-button"),
  detectInput: (name) => ipcRenderer.invoke("settings:detect-input", name),
  readInputs: (values) => ipcRenderer.invoke("settings:read-inputs", values),
  listControllers: () => ipcRenderer.invoke("settings:list-controllers"),
});
