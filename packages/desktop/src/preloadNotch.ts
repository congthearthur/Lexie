import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { CHANNELS, type NotchBridge, type NotchPointer } from './ipc'
import type { NotchView } from './notch/view'

// The notch page can only receive its view and the pointer, and report a click or that it is ready.
const bridge: NotchBridge = {
  onView: (listener) => {
    const handler = (_event: IpcRendererEvent, view: NotchView) => listener(view)
    ipcRenderer.on(CHANNELS.notchView, handler)
    return () => ipcRenderer.removeListener(CHANNELS.notchView, handler)
  },
  onPointer: (listener) => {
    const handler = (_event: IpcRendererEvent, offset: NotchPointer) => listener(offset)
    ipcRenderer.on(CHANNELS.notchPointer, handler)
    return () => ipcRenderer.removeListener(CHANNELS.notchPointer, handler)
  },
  click: () => ipcRenderer.send(CHANNELS.notchClick),
  ready: () => ipcRenderer.send(CHANNELS.notchReady),
}

contextBridge.exposeInMainWorld('notch', bridge)
