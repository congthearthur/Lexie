import { contextBridge, ipcRenderer } from 'electron'
import { type AppBridge, CHANNELS } from './ipc'

// Separate from the notch preload: the notch page can never reach settings or keys.
const bridge: AppBridge = {
  getState: () => ipcRenderer.invoke(CHANNELS.stateGet),
  saveSettings: (patch) => ipcRenderer.invoke(CHANNELS.settingsSave, patch),
  saveApiKey: (key) => ipcRenderer.invoke(CHANNELS.keySave, key),
  removeApiKey: () => ipcRenderer.invoke(CHANNELS.keyRemove),
  openPermission: (kind) => ipcRenderer.invoke(CHANNELS.permissionOpen, kind),
  getAwareness: () => ipcRenderer.invoke(CHANNELS.awarenessState),
}

contextBridge.exposeInMainWorld('ultronApp', bridge)
