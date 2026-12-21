import EmbeddedPostgres from '../backend/node_modules/embedded-postgres/dist/index.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { root, backend, freePort, ready, run, start, stop } from './runtime.mjs'
const testRoot = resolve(backend, '.local', 'browser-tests')
const folder = resolve(testRoot, randomUUID())
if (!folder.startsWith(testRoot + sep)) throw Error('Invalid managed test path')
await mkdir(folder, { recursive: true })
const [databasePort, apiPort, webPort] = await Promise.all([freePort(), freePort(), freePort()])
const password = randomBytes(32).toString('base64url')
const pg = new EmbeddedPostgres({
  databaseDir: folder,
  user: 'brandmart_e2e',
  password,
  port: databasePort,
  persistent: true,
  authMethod: 'scram-sha-256',
  postgresFlags: ['-h', '127.0.0.1'],
  onLog: () => {},
  onError: () => {},
})
const env = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: `postgresql://brandmart_e2e:${password}@127.0.0.1:${databasePort}/brandmart_browser_test`,
  ACCESS_TOKEN_SECRET: randomBytes(48).toString('base64url'),
  PORT: String(apiPort),
  AUTH_RATE_LIMIT: '10000',
  LOG_LEVEL: 'silent',
  CORS_ORIGINS: `http://127.0.0.1:${webPort}`,
  API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
  VITE_API_URL: '/api/v1',
  SEED_ADMIN_EMAIL: 'owner@brandmart.test',
  SEED_ADMIN_PASSWORD: `Aa1-${randomBytes(24).toString('base64url')}`,
  SEED_DEMO_DATA: 'false',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  BRAVE_SEARCH_API_KEY: '',
  LLM_API_KEY: '',
  LLM_MODEL: '',
  E2E_API_URL: `http://127.0.0.1:${apiPort}/api/v1`,
  E2E_BASE_URL: `http://127.0.0.1:${webPort}`,
  E2E_MANAGED_DATABASE: 'true',
}
let api,
  web,
  started = false
try {
  console.log('Preparing a dedicated PostgreSQL database for full-stack browser tests…')
  await pg.initialise()
  await pg.start()
  started = true
  await pg.createDatabase('brandmart_browser_test')
  const schema = await readFile(resolve(backend, 'prisma/schema.prisma'), 'utf8')
  const generatedSchema = await readFile(
    resolve(backend, 'node_modules/.prisma/client/schema.prisma'),
    'utf8',
  ).catch(() => '')
  // Reuse an up-to-date client while the local app has its Windows engine DLL open.
  if (schema !== generatedSchema)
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
  await ready(`http://127.0.0.1:${apiPort}/health/ready`, api)
  await run(resolve(root, 'node_modules/typescript/bin/tsc'), [], env)
  await run(resolve(root, 'node_modules/vite/bin/vite.js'), ['build'], {
    ...env,
    NODE_ENV: 'production',
  })
  web = start(
    resolve(root, 'node_modules/vite/bin/vite.js'),
    ['preview', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'],
    env,
  )
  await ready(env.E2E_BASE_URL, web)
  await run(
    resolve(root, 'node_modules/@playwright/test/cli.js'),
    ['test', ...process.argv.slice(2)],
    env,
  )
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await stop(web)
  await stop(api)
  if (started) await pg.stop()
  await rm(folder, { recursive: true, force: true })
}
