import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ApprovalState } from '@ultron/core'
import type { AskMessage } from './ask/controller'
import { CHANNELS, type UltronBridge } from './ipc'

// The only surface the renderer can reach. Keep it tiny and explicit.
const bridge: UltronBridge = {
  ask: (id, text, includeScreen, forcePicture) =>
    ipcRenderer.send(CHANNELS.askStart, { id, text, includeScreen, forcePicture }),
  cancelAsk: () => ipcRenderer.send(CHANNELS.askCancel),
  onAskEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, message: AskMessage) => listener(message)
    ipcRenderer.on(CHANNELS.askEvent, handler)
    return () => ipcRenderer.removeListener(CHANNELS.askEvent, handler)
  },
  overlayEscape: () => ipcRenderer.send(CHANNELS.overlayEscape),
  overlayResize: (height) => ipcRenderer.send(CHANNELS.overlayResize, height),
  onApprovalState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: ApprovalState) => listener(state)
    ipcRenderer.on(CHANNELS.approvalState, handler)
    return () => ipcRenderer.removeListener(CHANNELS.approvalState, handler)
  },
  approvalEvent: (id, event) => ipcRenderer.send(CHANNELS.approvalEvent, { id, event }),
  revise: (request) => ipcRenderer.invoke(CHANNELS.approvalRevise, request),
}

contextBridge.exposeInMainWorld('ultron', bridge)
