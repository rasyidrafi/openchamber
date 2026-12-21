#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { createInterface } from 'node:readline'

const root = resolve(import.meta.dirname, '../../../..')
const lab = join(root, 'tools/react-lab/lab.mjs')
const example = resolve(import.meta.dirname, '../assets/example.tsx')
const usage = 'node .agents/skills/react-mockup/scripts/render.mjs [scene.tsx | -]'

async function capture(scene, output) {
  const child = spawn(process.execPath, [lab, 'start', scene, output], {
    cwd: root, env: { ...process.env, TMPDIR: dirname(output) }, stdio: ['ignore', 'pipe', 'inherit'],
  })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })
  let ready = false
  let failure
  const stop = () => {
    if (!child.killed) child.kill('SIGTERM')
  }
  const cancel = () => { failure = 'Capture interrupted'; stop() }
  const timeout = setTimeout(() => { failure = 'React Lab timed out'; stop() }, 90_000)
  process.once('SIGINT', cancel)
  process.once('SIGTERM', cancel)
  try {
    lines.on('line', line => {
      let result
      try { result = JSON.parse(line) } catch { console.error(line); return }
      if (result?.output === output && result.command === 'start' && !result.error) {
        try {
          execFileSync(process.execPath, [lab, 'close', output], { cwd: root, timeout: 50_000 })
          ready = true
        } catch (error) {
          failure = error.message
          stop()
        }
      }
    })
    const [code, signal] = await closed
    if (failure) throw Error(failure)
    if (!ready || code !== 0) throw Error(`React Lab failed (${signal ?? code}). See the diagnostic above.`)
  } finally {
    clearTimeout(timeout)
    process.off('SIGINT', cancel)
    process.off('SIGTERM', cancel)
    lines.close()
  }
}

async function main() {
  const [input = example, ...extra] = process.argv.slice(2)
  if (input === '--help') return console.log(usage)
  if (extra.length || (input !== '-' && !/\.[jt]sx$/.test(input))) throw Error(usage)
  const source = input === '-' ? readFileSync(0, 'utf8') : null
  const file = source === null ? await realpath(input) : null
  const base = '/tmp/opencode'
  await mkdir(base, { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(join(base, 'oc-mockup-'))
  const scratch = join(dir, 'work')
  const scene = file ?? join(scratch, 'scene.tsx')
  const output = join(scratch, 'lab')
  const image = join(dir, 'mockup.png')
  try {
    await mkdir(scratch, { mode: 0o700 })
    if (!file) await writeFile(scene, source, { mode: 0o600 })
    await capture(scene, output)
    await rename(join(output, 'before.png'), image)
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  console.log(image)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
