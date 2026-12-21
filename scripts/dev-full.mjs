import EmbeddedPostgres from '../backend/node_modules/embedded-postgres/dist/index.js'
import { parse } from '../backend/node_modules/dotenv/lib/main.js'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { root, backend, freePort, ready, run, start, stop } from './runtime.mjs'
const file = resolve(backend, '.env.local')
if (!existsSync(file)) {
  const port = await freePort(),
    password = randomBytes(32).toString('base64url')
  await writeFile(
    file,
    `NODE_ENV=development\nPORT=4000\nDATABASE_URL=postgresql://brandmart_local:${password}@127.0.0.1:${port}/brandmart_local\nACCESS_TOKEN_SECRET=${randomBytes(48).toString('base64url')}\nSEED_ADMIN_EMAIL=owner@brandmart.local\nSEED_ADMIN_PASSWORD=Aa1-${randomBytes(24).toString('base64url')}\nSEED_DEMO_DATA=false\nBRANDMART_LOCAL_DATABASE=true\nCORS_ORIGINS=http://127.0.0.1:5173,http://localhost:5173\n`,
    { mode: 0o600 },
  )
}
const env = { ...process.env, ...parse(await readFile(file)), VITE_API_URL: '/api/v1' }
const database = new URL(env.DATABASE_URL)
env.API_PROXY_TARGET = `http://127.0.0.1:${env.PORT || 4000}`
let pg,
  api,
  worker,
  web,
  started = false,
  stopping = false
async function cleanup() {
  if (stopping) return
  stopping = true
  await stop(web)
  await stop(worker)
  await stop(api)
  if (started) await pg.stop()
}
process.once('SIGINT', () => void cleanup())
process.once('SIGTERM', () => void cleanup())
try {
  if (env.BRANDMART_LOCAL_DATABASE === 'true') {
    const folder = resolve(backend, '.local', 'development-postgres')
    await mkdir(folder, { recursive: true })
    pg = new EmbeddedPostgres({
      databaseDir: folder,
      user: decodeURIComponent(database.username),
      password: decodeURIComponent(database.password),
      port: Number(database.port),
      persistent: true,
      authMethod: 'scram-sha-256',
      postgresFlags: ['-h', '127.0.0.1'],
      onLog: () => {},
      onError: () => {},
    })
    if (!existsSync(resolve(folder, 'PG_VERSION'))) await pg.initialise()
    await pg.start()
    started = true
    const client = pg.getPgClient('postgres', '127.0.0.1')
    await client.connect()
    const result = await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [
      'brandmart_local',
    ])
    await client.end()
    if (!result.rowCount) await pg.createDatabase('brandmart_local')
  }
  await run(resolve(backend, 'node_modules/prisma/build/index.js'), ['generate'], env, backend)
  await run(
    resolve(backend, 'node_modules/typescript/bin/tsc'),
    ['-p', 'tsconfig.json'],
    env,
    backend,
  )
  await run(
    resolve(backend, 'node_modules/prisma/build/index.js'),
    ['migrate', 'deploy'],
    env,
    backend,
  )
  await run(resolve(backend, 'dist/prisma/seed.js'), [], env, backend)
  api = start(resolve(backend, 'dist/src/server.js'), [], env, backend)
  await ready(`${env.API_PROXY_TARGET}/health/ready`, api)
  worker = start(resolve(backend, 'dist/src/worker.js'), [], env, backend)
  web = start(
    resolve(root, 'node_modules/vite/bin/vite.js'),
    ['--host', '127.0.0.1', '--port', '5173', '--strictPort'],
    env,
  )
  await ready('http://127.0.0.1:5173', web)
  console.log(
    'BrandMart: http://127.0.0.1:5173 · API documentation: http://127.0.0.1:4000/api/docs',
  )
  console.log(
    'Local owner credentials are in backend/.env.local. No default password or sample catalog was installed.',
  )
  await new Promise((accept, reject) => {
    for (const child of [api, worker, web])
      child.once('exit', (code) =>
        stopping || code === 0 ? accept() : reject(Error('A BrandMart service stopped.')),
      )
  })
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await cleanup()
}
