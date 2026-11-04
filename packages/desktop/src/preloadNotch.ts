import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ApprovalEvent } from '@ultron/core'
import type { ReviseRequest } from './approval/input'
import type { PauseOption } from './awareness/pause'
import type { ChipId } from './chat/thread'
import { CHANNELS, type NotchBridge, type DayReply, type NotchPointer, type ReviseReply, type ThreadView } from './ipc'
import type { NotchView } from './notch/view'

// The notch page can only receive its view, the pointer and today's thread, and report what the user did.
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
  onThread: (listener) => {
    const handler = (_event: IpcRendererEvent, thread: ThreadView) => listener(thread)
    ipcRenderer.on(CHANNELS.notchThread, handler)
    return () => ipcRenderer.removeListener(CHANNELS.notchThread, handler)
  },
  click: () => ipcRenderer.send(CHANNELS.notchClick),
  ready: () => ipcRenderer.send(CHANNELS.notchReady),
  chip: (messageId: string, chip: ChipId) => ipcRenderer.send(CHANNELS.notchChip, { messageId, chip }),
  ask: (id, text, includeScreen, forcePicture) => ipcRenderer.send(CHANNELS.notchAsk, { id, text, includeScreen, forcePicture }),
  cancelAsk: () => ipcRenderer.send(CHANNELS.notchCancel),
  escape: () => ipcRenderer.send(CHANNELS.notchEscape),
  togglePin: () => ipcRenderer.send(CHANNELS.notchPin),
  approvalEvent: (id: string, event: ApprovalEvent) => ipcRenderer.send(CHANNELS.notchApproval, { id, event }),
  revise: (request: ReviseRequest): Promise<ReviseReply> => ipcRenderer.invoke(CHANNELS.notchRevise, request),
  getDay: (): Promise<DayReply> => ipcRenderer.invoke(CHANNELS.notchDay),
  pause: (option: PauseOption) => ipcRenderer.send(CHANNELS.notchPause, { option }),
  resume: () => ipcRenderer.send(CHANNELS.notchResume),
  openSettings: () => ipcRenderer.send(CHANNELS.notchSettings),
  poke: () => ipcRenderer.send(CHANNELS.notchPoke),
  noticeShown: () => ipcRenderer.send(CHANNELS.notchNoticeShown),
  wake: () => ipcRenderer.send(CHANNELS.notchWake),
}

contextBridge.exposeInMainWorld('notch', bridge)
