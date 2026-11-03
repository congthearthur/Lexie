import { deflateSync } from 'node:zlib'

const RING_RADIUS_RATIO = 0.38
const RING_THICKNESS_RATIO = 0.09
const DOT_RADIUS_RATIO = 0.12
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** One-pixel soft edge: 1 well inside a shape, 0 well outside. */
const coverage = (signedInsideDistance: number): number =>
  clamp01(0.5 + signedInsideDistance)

function pixelAlpha(x: number, y: number, size: number): number {
  const centre = size / 2
  const distance = Math.hypot(x + 0.5 - centre, y + 0.5 - centre)
  const ringRadius = size * RING_RADIUS_RATIO
  const halfThickness = (size * RING_THICKNESS_RATIO) / 2
  const ring = coverage(halfThickness - Math.abs(distance - ringRadius))
  const dot = coverage(size * DOT_RADIUS_RATIO - distance)
  return Math.round(255 * Math.max(ring, dot))
}

/** Black ring with a centre dot on a transparent square, as RGBA bytes. */
export function renderRingIcon(size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      rgba[(y * size + x) * 4 + 3] = pixelAlpha(x, y, size)
    }
  }
  return rgba
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** Encodes square RGBA pixels as an 8-bit PNG. */
export function encodePng(rgba: Uint8Array, size: number): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6, 0, 0, 0], 8) // bit depth 8, colour type RGBA, defaults

  const stride = size * 4
  const raw = Buffer.alloc(size * (1 + stride))
  for (let y = 0; y < size; y += 1) {
    raw[y * (1 + stride)] = 0 // filter: none
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1)
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
