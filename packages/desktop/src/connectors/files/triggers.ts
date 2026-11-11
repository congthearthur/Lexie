import type { Trigger, TriggerHit } from '@ultron/core'
import type { FileKind, FilesClient } from './client'
import { findRoot, formatBytes } from './roots'
import { displayName } from './tidy'
import path from 'node:path'

const GB = 1024 ** 3
const COUNT_BUCKET = 10
const PERCENT_BUCKET = 5
const KINDS: readonly (FileKind | 'any')[] = ['any', 'screenshot', 'installer', 'document', 'image', 'archive', 'other']

const NOUN: Readonly<Record<FileKind | 'any', string>> = { any: 'files', screenshot: 'screenshots', installer: 'installers', document: 'documents', image: 'images', archive: 'archives', other: 'other files' }

/** A check that can fail (a disk that went away, a folder that is unreadable) just notices nothing this time. */
async function quietly(check: () => Promise<readonly TriggerHit[]>): Promise<readonly TriggerHit[]> {
  try {
    return await check()
  } catch {
    return []
  }
}

/** What Lexie can notice about files. Hits carry the folder's name and a number, never a file name or a path. */
export function createFilesTriggers(client: FilesClient): readonly Trigger[] {
  const folderSize: Trigger = {
    name: 'folder_size_over',
    description: 'One of the chosen folders holds more than a number of gigabytes.',
    input: { type: 'object', properties: { folder: { type: 'string', description: 'A chosen folder, by name.' }, gigabytes: { type: 'number', description: 'The size in gigabytes.' } }, required: ['folder', 'gigabytes'] },
    check: (params) => quietly(async () => {
      const root = findRoot(client, params.folder)
      if (root === undefined || typeof params.gigabytes !== 'number') return []
      const scanned = await client.scanSize(root)
      if (scanned.bytes < params.gigabytes * GB) return []
      const name = displayName(path.basename(root))
      return [{
        key: `files.size|${root}|${Math.floor(scanned.bytes / GB)}`,
        title: `${name} is using ${formatBytes(scanned.bytes)}`,
        detail: `${scanned.files}${scanned.truncated ? '+' : ''} files. I can show what takes the space.`,
        data: { folder: name, size: formatBytes(scanned.bytes) },
      }]
    }),
  }

  const fileCount: Trigger = {
    name: 'file_count_over',
    description: 'One of the chosen folders holds more than a number of files (of one kind, or any).',
    input: { type: 'object', properties: { folder: { type: 'string', description: 'A chosen folder, by name.' }, count: { type: 'number', description: 'How many files.' }, kind: { type: 'string', description: 'Only this kind of file (default: any).', enum: KINDS } }, required: ['folder', 'count'] },
    check: (params) => quietly(async () => {
      const root = findRoot(client, params.folder)
      if (root === undefined || typeof params.count !== 'number') return []
      const kind = (typeof params.kind === 'string' && (KINDS as readonly string[]).includes(params.kind) ? params.kind : 'any') as FileKind | 'any'
      const { entries } = await client.list(root)
      const n = entries.filter((entry) => kind === 'any' || entry.kind === kind).length
      if (n < params.count) return []
      const name = displayName(path.basename(root))
      return [{
        key: `files.count|${root}|${kind}|${Math.floor(n / COUNT_BUCKET) * COUNT_BUCKET}`,
        title: `${n} ${NOUN[kind]} in ${name}`,
        detail: 'I can suggest a tidy.',
        data: { folder: name, count: String(n) },
      }]
    }),
  }

  const diskFull: Trigger = {
    name: 'disk_nearly_full',
    description: 'The disk is fuller than a percentage.',
    input: { type: 'object', properties: { percent: { type: 'number', description: 'How full, in percent.' } }, required: ['percent'] },
    check: (params) => quietly(async () => {
      if (typeof params.percent !== 'number') return []
      const used = Math.round((await client.diskUsage()).usedFraction * 100)
      if (used < params.percent) return []
      return [{ key: `files.disk|${Math.floor(used / PERCENT_BUCKET) * PERCENT_BUCKET}`, title: `Your disk is ${used}% full`, detail: 'I can show what takes the most space.', data: { percent: String(used) } }]
    }),
  }

  return [folderSize, fileCount, diskFull]
}
