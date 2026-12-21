import EmbeddedPostgres from 'embedded-postgres'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolve, sep } from 'node:path'
import { mkdir, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import net from 'node:net'
const root = fileURLToPath(new URL('../', import.meta.url))
const testRoot = resolve(root, '.local', 'tests')
const folder = resolve(testRoot, randomUUID())
if (!folder.startsWith(testRoot + sep)) throw Error('Test database directory escaped the workspace')
await mkdir(folder, { recursive: true })
const port = await new Promise((accept, reject) => {
  const server = net.createServer()
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const p = server.address().port
    server.close(() => accept(p))
  })
})
process.env.PG_LOCAL_TEST_PASSWORD = randomBytes(32).toString('base64url')
const pg = new EmbeddedPostgres({
  databaseDir: folder,
  user: 'brandmart_test',
  password: process.env.PG_LOCAL_TEST_PASSWORD,
  port,
  persistent: true,
  authMethod: 'scram-sha-256',
  postgresFlags: ['-h', '127.0.0.1'],
  onLog: () => {},
  onError: (message) =>
    console.error(
      'PostgreSQL:',
      String(message).replaceAll(process.env.PG_LOCAL_TEST_PASSWORD, '[REDACTED]'),
    ),
})
function run(file, args, env) {
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, [file, ...args], {
      cwd: root,
      env,
      stdio: 'inherit',
      windowsHide: true,
    })
    child.on('error', reject)
    child.on('exit', (code) =>
      code === 0 ? accept() : reject(Error(`Command exited with ${code}`)),
    )
  })
}
const env = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: `postgresql://brandmart_test:${process.env.PG_LOCAL_TEST_PASSWORD}@127.0.0.1:${port}/brandmart_integration_test`,
  ACCESS_TOKEN_SECRET: randomBytes(48).toString('base64url'),
  AUTH_RATE_LIMIT: '10000',
  LOG_LEVEL: 'silent',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  BRAVE_SEARCH_API_KEY: '',
  LLM_API_KEY: '',
  CORS_ORIGINS: 'http://localhost:5173',
  TEST_DATABASE_MANAGED: 'true',
  TEST_STRIPE_API_KEY: 'sk_test_' + randomBytes(24).toString('hex'),
  TEST_STRIPE_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
}
let started = false
try {
  console.log('Starting isolated PostgreSQL integration database…')
  await pg.initialise()
  await pg.start()
  started = true
  await pg.createDatabase('brandmart_integration_test')
  await run(resolve(root, 'node_modules/prisma/build/index.js'), ['migrate', 'deploy'], env)
  await run(resolve(root, 'node_modules/vitest/vitest.mjs'), ['run', ...process.argv.slice(2)], env)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  if (started) await pg.stop()
  await rm(folder, { recursive: true, force: true })
}
