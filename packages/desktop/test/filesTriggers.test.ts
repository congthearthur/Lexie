import { describe, expect, test } from 'vitest'
import type { FileEntry, FilesClient } from '../src/connectors/files/client'
import { createFilesConnector } from '../src/connectors/files/connector'
import { createFilesTriggers } from '../src/connectors/files/triggers'

const GB = 1024 ** 3
const ROOT = '/Users/me/Downloads'
const ctx = { now: new Date(2026, 10, 11, 12, 0), timeZone: 'Europe/Paris' }
const entry = (name: string, kind: FileEntry['kind']): FileEntry => ({ path: `${ROOT}/${name}`, name, bytes: 1, modifiedAt: 1, kind })

function client(opts: { bytes?: number; truncated?: boolean; entries?: FileEntry[]; used?: number; fail?: boolean } = {}): FilesClient {
  const boom = async (): Promise<never> => { throw new Error('disk exploded') }
  return {
    roots: () => [ROOT],
    list: opts.fail ? boom : async (folder) => ({ entries: folder === ROOT ? (opts.entries ?? []) : [], truncated: false }),
    scanSize: opts.fail ? boom : async (folder) => (folder === ROOT ? { bytes: opts.bytes ?? 0, files: 41, truncated: opts.truncated ?? false } : { bytes: 0, files: 0, truncated: false }),
    diskUsage: opts.fail ? boom : async () => ({ usedFraction: opts.used ?? 0.5 }),
    move: async () => ({ ok: false, reason: 'failed' }),
    trash: async () => ({ ok: false, reason: 'failed' }),
    restore: async () => ({ ok: false, reason: 'failed' }),
  }
}
const trigger = (c: FilesClient, name: string) => createFilesTriggers(c).find((t) => t.name === name)!

describe('folder_size_over', () => {
  test('below the limit nothing; above it one hit, with the same key while the size stays in the same gigabyte', async () => {
    const small = await trigger(client({ bytes: 1.9 * GB }), 'folder_size_over').check({ folder: 'Downloads', gigabytes: 2 }, ctx)
    expect(small).toEqual([])
    const a = await trigger(client({ bytes: 2.1 * GB }), 'folder_size_over').check({ folder: 'Downloads', gigabytes: 2 }, ctx)
    const b = await trigger(client({ bytes: 2.9 * GB }), 'folder_size_over').check({ folder: 'Downloads', gigabytes: 2 }, ctx)
    const c = await trigger(client({ bytes: 3.2 * GB }), 'folder_size_over').check({ folder: 'Downloads', gigabytes: 2 }, ctx)
    expect(a).toHaveLength(1)
    expect(b[0]!.key).toBe(a[0]!.key)
    expect(c[0]!.key).not.toBe(a[0]!.key)
    expect(a[0]).toMatchObject({ title: 'Downloads is using 2.1 GB', data: { folder: 'Downloads', size: '2.1 GB' } })
  })

  test('a folder that is not a chosen one, or one that cannot be read, gives no hit and never throws', async () => {
    expect(await trigger(client({ bytes: 9 * GB }), 'folder_size_over').check({ folder: '/etc', gigabytes: 1 }, ctx)).toEqual([])
    expect(await trigger(client({ fail: true }), 'folder_size_over').check({ folder: 'Downloads', gigabytes: 1 }, ctx)).toEqual([])
  })

  test('a folder too big to finish scanning still reports what it found', async () => {
    const hits = await trigger(client({ bytes: 5 * GB, truncated: true }), 'folder_size_over').check({ folder: 'Downloads', gigabytes: 2 }, ctx)
    expect(hits).toHaveLength(1)
  })
})

describe('file_count_over', () => {
  const shots = Array.from({ length: 34 }, (_, i) => entry(`SECRET-Screenshot ${i}.png`, 'screenshot'))
  const docs = Array.from({ length: 10 }, (_, i) => entry(`doc${i}.pdf`, 'document'))

  test('counts the chosen kind (or all files) and keeps one key for a pile that grows a little', async () => {
    const t = (n: number) => trigger(client({ entries: [...shots.slice(0, n), ...docs] }), 'file_count_over')
    expect(await t(25).check({ folder: 'Downloads', count: 30, kind: 'screenshot' }, ctx)).toEqual([])
    const a = await t(31).check({ folder: 'Downloads', count: 30, kind: 'screenshot' }, ctx)
    const b = await t(33).check({ folder: 'Downloads', count: 30, kind: 'screenshot' }, ctx)
    const c = await t(34).check({ folder: 'Downloads', count: 30 }, ctx)
    expect(a[0]!.key).toBe(b[0]!.key)
    expect(c).toHaveLength(1)
    expect(a[0]).toMatchObject({ title: '31 screenshots in Downloads', data: { folder: 'Downloads', count: '31' } })
  })

  test('a hit never carries a file name', async () => {
    const hits = await trigger(client({ entries: shots }), 'file_count_over').check({ folder: 'Downloads', count: 5, kind: 'screenshot' }, ctx)
    expect(JSON.stringify(hits)).not.toContain('SECRET')
  })
})

describe('disk_nearly_full', () => {
  test('hits at or above the percentage, in steps of five so it does not repeat for every percent', async () => {
    expect(await trigger(client({ used: 0.88 }), 'disk_nearly_full').check({ percent: 90 }, ctx)).toEqual([])
    const a = await trigger(client({ used: 0.91 }), 'disk_nearly_full').check({ percent: 90 }, ctx)
    const b = await trigger(client({ used: 0.93 }), 'disk_nearly_full').check({ percent: 90 }, ctx)
    const c = await trigger(client({ used: 0.96 }), 'disk_nearly_full').check({ percent: 90 }, ctx)
    expect(a[0]!.key).toBe(b[0]!.key)
    expect(c[0]!.key).not.toBe(a[0]!.key)
    expect(a[0]).toMatchObject({ title: 'Your disk is 91% full' })
  })

  test('an unreadable disk gives no hit', async () => {
    expect(await trigger(client({ fail: true }), 'disk_nearly_full').check({ percent: 50 }, ctx)).toEqual([])
  })
})

test('the connector offers the three triggers, each with a schema that names its fields', () => {
  const connector = createFilesConnector(client(), { record: () => '', undo: async () => ({ restored: 0, skipped: 0 }), list: () => [] }, { now: () => 0 })
  expect(connector.triggers?.map((t) => t.name)).toEqual(['folder_size_over', 'file_count_over', 'disk_nearly_full'])
  expect(Object.keys(connector.triggers![0]!.input.properties)).toEqual(['folder', 'gigabytes'])
})
