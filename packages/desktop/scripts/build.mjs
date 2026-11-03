import { build } from 'esbuild'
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
])

await Promise.all(
  ['index.html', 'ultron.css'].map((file) => cp(`src/renderer/${file}`, `${outdir}/renderer/${file}`)),
)

// The mascot sheet is inlined so the overlay needs no extra request under its strict CSP.
const MASCOT_MARKER = '<!-- MASCOT_SHEET -->'
const [overlayHtml, mascotSheet] = await Promise.all([
  readFile('src/renderer/overlay.html', 'utf8'),
  readFile('src/renderer/mascot-sheet.html', 'utf8'),
])
if (!overlayHtml.includes(MASCOT_MARKER)) throw new Error('overlay.html is missing the mascot marker')
await writeFile(`${outdir}/renderer/overlay.html`, overlayHtml.replace(MASCOT_MARKER, () => mascotSheet))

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
