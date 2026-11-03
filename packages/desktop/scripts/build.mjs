import { build } from 'esbuild'
import { cp, mkdir } from 'node:fs/promises'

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
  ['index.html', 'overlay.html', 'ultron.css'].map((file) =>
    cp(`src/renderer/${file}`, `${outdir}/renderer/${file}`),
  ),
)
