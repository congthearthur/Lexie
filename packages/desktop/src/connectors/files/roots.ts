import path from 'node:path'
import type { FilesClient } from './client'

/** A chosen folder by its name (Downloads) or its full path; undefined for anything else. */
export function findRoot(client: FilesClient, asked: unknown): string | undefined {
  const wanted = typeof asked === 'string' ? asked.trim() : ''
  if (wanted === '') return undefined
  return client.roots().find((root) => root === wanted || path.basename(root).toLowerCase() === wanted.toLowerCase())
}

const MEGABYTE = 1024 * 1024

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= MEGABYTE) return `${(bytes / MEGABYTE).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
