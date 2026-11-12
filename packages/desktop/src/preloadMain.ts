import { contextBridge, ipcRenderer } from 'electron'
import { type AppBridge, CHANNELS } from './ipc'

// Separate from the notch preload: the notch page can never reach settings or keys.
const bridge: AppBridge = {
  getState: () => ipcRenderer.invoke(CHANNELS.stateGet),
  saveSettings: (patch) => ipcRenderer.invoke(CHANNELS.settingsSave, patch),
  saveApiKey: (key) => ipcRenderer.invoke(CHANNELS.keySave, key),
  removeApiKey: () => ipcRenderer.invoke(CHANNELS.keyRemove),
  whatsappPair: () => ipcRenderer.invoke(CHANNELS.whatsappPair),
  whatsappUnpair: () => ipcRenderer.invoke(CHANNELS.whatsappUnpair),
  openPermission: (kind) => ipcRenderer.invoke(CHANNELS.permissionOpen, kind),
  getAwareness: () => ipcRenderer.invoke(CHANNELS.awarenessState),
  watchers: {
    state: () => ipcRenderer.invoke(CHANNELS.watchersState),
    addTemplate: (id) => ipcRenderer.invoke(CHANNELS.watchersAddTemplate, id),
    saveRule: (rule) => ipcRenderer.invoke(CHANNELS.watchersSaveRule, rule),
    setEnabled: (id, enabled) => ipcRenderer.invoke(CHANNELS.watchersSetEnabled, { id, enabled }),
    removeRule: (id) => ipcRenderer.invoke(CHANNELS.watchersRemoveRule, id),
    noticedDetail: (id) => ipcRenderer.invoke(CHANNELS.watchersNoticed, id),
    setNoticedStatus: (id, status) => ipcRenderer.invoke(CHANNELS.watchersSetStatus, { id, status }),
    clearNoticed: () => ipcRenderer.invoke(CHANNELS.watchersClear),
    runProposal: (id) => ipcRenderer.invoke(CHANNELS.watchersRun, id),
    undoList: () => ipcRenderer.invoke(CHANNELS.watchersUndoList),
    undo: (id) => ipcRenderer.invoke(CHANNELS.watchersUndo, id),
    saveSettings: (patch) => ipcRenderer.invoke(CHANNELS.watchersSettings, patch),
    addFolder: () => ipcRenderer.invoke(CHANNELS.watchersAddFolder),
    removeFolder: (path) => ipcRenderer.invoke(CHANNELS.watchersRemoveFolder, path),
    draftFromSentence: (sentence) => ipcRenderer.invoke(CHANNELS.watchersSentence, sentence),
    tell: (text) => ipcRenderer.invoke(CHANNELS.watchersTell, text),
    onOpenNoticed(listener) {
      const handler = (_event: Electron.IpcRendererEvent, id: unknown): void => {
        if (typeof id === 'string') listener(id)
      }
      ipcRenderer.on(CHANNELS.watchersOpened, handler)
      return () => ipcRenderer.removeListener(CHANNELS.watchersOpened, handler)
    },
  },
}

contextBridge.exposeInMainWorld('ultronApp', bridge)
