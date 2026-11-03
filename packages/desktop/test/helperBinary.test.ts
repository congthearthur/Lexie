import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { runHelperBinary } from '../src/screen/helperBinary'

const dir = mkdtempSync(path.join(tmpdir(), 'ultron-helper-test-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function script(name: string, body: string): string {
  const file = path.join(dir, name)
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  return file
}

describe('runHelperBinary', () => {
  test('returns the output and a zero exit code', async () => {
    const run = runHelperBinary(script('ok.sh', 'echo "{\\"ok\\":true}"'))
    expect(await run(['read'])).toEqual({ stdout: '{"ok":true}\n', exitCode: 0 })
  })

  test('passes arguments and stdin through', async () => {
    const run = runHelperBinary(script('echo.sh', 'echo "args:$1 $2"; cat'))
    const result = await run(['ocr', 'x'], Buffer.from('image-bytes'))
    expect(result.stdout).toBe('args:ocr x\nimage-bytes')
  })

  test('reports a non-zero exit code instead of throwing', async () => {
    const run = runHelperBinary(script('fail.sh', 'echo partial; exit 3'))
    expect(await run([])).toEqual({ stdout: 'partial\n', exitCode: 3 })
  })

  test('rejects when the helper runs past the timeout', async () => {
    const run = runHelperBinary(script('slow.sh', 'sleep 5'), { timeoutMs: 200 })
    const started = Date.now()
    await expect(run([])).rejects.toBeDefined()
    expect(Date.now() - started).toBeLessThan(3000)
  })

  test('rejects when the helper prints more than the output cap', async () => {
    const run = runHelperBinary(script('big.sh', 'head -c 200000 /dev/zero | tr "\\0" "a"'), { maxOutputBytes: 1000 })
    await expect(run([])).rejects.toBeDefined()
  })

  test('rejects when the binary does not exist', async () => {
    await expect(runHelperBinary(path.join(dir, 'missing'))([])).rejects.toBeDefined()
  })

  test('does not crash when the helper exits without reading a large stdin', async () => {
    const run = runHelperBinary(script('deaf.sh', 'echo done'))
    const result = await run([], Buffer.alloc(2_000_000, 1))
    expect(result.stdout).toBe('done\n')
  })
})
