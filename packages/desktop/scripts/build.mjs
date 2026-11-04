import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'

const outdir = 'dist'
await mkdir(`${outdir}/renderer`, { recursive: true })

const shared = { bundle: true, sourcemap: true, logLevel: 'info' }

await Promise.all([
  build({
    ...shared,
    entryPoints: ['src/main.ts'],
    outfile: `${outdir}/main.cjs`,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    ...shared,
    entryPoints: ['src/preload.ts'],
    outfile: `${outdir}/preload.cjs`,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    ...shared,
    entryPoints: ['src/preloadNotch.ts'],
    outfile: `${outdir}/preloadNotch.cjs`,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    ...shared,
    entryPoints: ['src/preloadMain.ts'],
    outfile: `${outdir}/preloadMain.cjs`,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    ...shared,
    entryPoints: ['src/renderer/app.ts'],
    outfile: `${outdir}/renderer/app.js`,
    platform: 'browser',
    format: 'iife',
    target: 'chrome140',
  }),
  build({
    ...shared,
    entryPoints: ['src/renderer/overlay.ts'],
    outfile: `${outdir}/renderer/overlay.js`,
    platform: 'browser',
    format: 'iife',
    target: 'chrome140',
  }),
  build({
    ...shared,
    entryPoints: ['src/renderer/notch.ts'],
    outfile: `${outdir}/renderer/notch.js`,
    platform: 'browser',
    format: 'iife',
    target: 'chrome140',
  }),
])

await Promise.all(
  ['index.html', 'ultron.css'].map((file) => cp(`src/renderer/${file}`, `${outdir}/renderer/${file}`)),
)

// The mascot sheet is inlined so the overlay needs no extra request under its strict CSP.
const MASCOT_MARKER = '<!-- MASCOT_SHEET -->'
const mascotSheet = await readFile('src/renderer/mascot-sheet.html', 'utf8')
for (const page of ['overlay.html', 'notch.html']) {
  const html = await readFile(`src/renderer/${page}`, 'utf8')
  if (!html.includes(MASCOT_MARKER)) throw new Error(`${page} is missing the mascot marker`)
  await writeFile(`${outdir}/renderer/${page}`, html.replace(MASCOT_MARKER, () => mascotSheet))
}

// Fonts are bundled locally: the overlay CSP allows no remote fonts.
await mkdir(`${outdir}/renderer/fonts`, { recursive: true })
await Promise.all(
  [
    ['fraunces', 'fraunces-latin-wght-normal.woff2'],
    ['inter', 'inter-latin-wght-normal.woff2'],
  ].map(([pkg, file]) =>
    cp(
      new URL(`../../../node_modules/@fontsource-variable/${pkg}/files/${file}`, import.meta.url),
      `${outdir}/renderer/fonts/${file}`,
    ),
  ),
)

// macOS screen reader helper. Skipped elsewhere and when no Swift compiler is installed, so CI still builds.
if (process.platform === 'darwin') {
  await mkdir(`${outdir}/helper`, { recursive: true })
  try {
    execFileSync(
      'swiftc',
      [
        '-O',
        '-o',
        `${outdir}/helper/ultron-reader`,
        'native/macos/ultron-reader/main.swift',
        '-framework',
        'AppKit',
        '-framework',
        'ApplicationServices',
        '-framework',
        'Vision',
        '-framework',
        'Carbon',
      ],
      { stdio: 'inherit' },
    )
  } catch {
    console.warn('[build] swiftc unavailable or failed: the screen reader helper was not built')
  }
}
