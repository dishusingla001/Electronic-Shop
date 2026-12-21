import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
process.env.DATABASE_URL ||= 'postgresql://127.0.0.1/brandmart_documentation'
process.env.ACCESS_TOKEN_SECRET ||= randomBytes(48).toString('base64url')
process.env.NODE_ENV = 'development'
process.env.LOG_LEVEL = 'silent'
await import('../dist/src/app.js')
const { openApi } = await import('../dist/src/lib/api.js')
const { db } = await import('../dist/src/lib/db.js')
await mkdir(new URL('../docs/', import.meta.url), { recursive: true })
const spec = openApi()
await writeFile(
  new URL('../docs/openapi.json', import.meta.url),
  JSON.stringify(spec, null, 2) + '\n',
)
console.log(
  `Exported ${Object.values(spec.paths).reduce((sum, path) => sum + Object.keys(path).length, 0)} documented operations.`,
)
await db.$disconnect()
