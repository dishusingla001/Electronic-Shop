import { spawn } from 'node:child_process'
import net from 'node:net'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export const root = fileURLToPath(new URL('../', import.meta.url))
export const backend = resolve(root, 'backend')
export function start(file, args, env, cwd = root) {
  return spawn(process.execPath, [file, ...args], { cwd, env, stdio: 'inherit', windowsHide: true })
}
export function run(file, args, env, cwd = root) {
  return new Promise((accept, reject) => {
    const child = start(file, args, env, cwd)
    child.once('error', reject)
    child.once('exit', (code) =>
      code === 0 ? accept() : reject(Error(`Process exited with code ${code}`)),
    )
  })
}
export const freePort = () =>
  new Promise((accept, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => accept(port))
    })
  })
export async function ready(url, child) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw Error('Service stopped before becoming ready.')
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw Error('Service did not become ready.')
}
export async function stop(child) {
  if (!child || child.exitCode !== null) return
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGTERM')
  await exited
}
