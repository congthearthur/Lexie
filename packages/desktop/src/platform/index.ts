export type PlatformId = 'macos' | 'windows' | 'linux'

/**
 * Everything the shell needs to know that differs per OS. Native capabilities
 * (capture, accessibility, app automation) are added here as they are built,
 * so core logic never branches on process.platform.
 */
export interface Platform {
  readonly id: PlatformId
  readonly quickAskHotkey: string
  readonly quitWhenAllWindowsClosed: boolean
}

const MACOS: Platform = {
  id: 'macos',
  quickAskHotkey: 'Command+Shift+Space',
  quitWhenAllWindowsClosed: false,
}

const WINDOWS: Platform = {
  id: 'windows',
  quickAskHotkey: 'Control+Shift+Space',
  quitWhenAllWindowsClosed: true,
}

const LINUX: Platform = {
  id: 'linux',
  quickAskHotkey: 'Control+Shift+Space',
  quitWhenAllWindowsClosed: true,
}

export function getPlatform(nodePlatform: string): Platform {
  switch (nodePlatform) {
    case 'darwin':
      return MACOS
    case 'win32':
      return WINDOWS
    case 'linux':
      return LINUX
    default:
      throw new Error(`Unsupported platform: ${nodePlatform}`)
  }
}
