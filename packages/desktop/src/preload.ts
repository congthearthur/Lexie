import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AskMessage } from './ask/controller'
import { CHANNELS, type UltronBridge } from './ipc'

// The only surface the renderer can reach. Keep it tiny and explicit.
const bridge: UltronBridge = {
  ask: (id, text, includeScreen) =>
    ipcRenderer.send(CHANNELS.askStart, { id, text, includeScreen }),
  cancelAsk: () => ipcRenderer.send(CHANNELS.askCancel),
  onAskEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, message: AskMessage) => listener(message)
    ipcRenderer.on(CHANNELS.askEvent, handler)
    return () => ipcRenderer.removeListener(CHANNELS.askEvent, handler)
  },
  overlayEscape: () => ipcRenderer.send(CHANNELS.overlayEscape),
  overlayResize: (height) => ipcRenderer.send(CHANNELS.overlayResize, height),
}

contextBridge.exposeInMainWorld('ultron', bridge)
