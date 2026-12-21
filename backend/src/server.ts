import { createApp } from './app.js'
import { config } from './config.js'
import { db } from './lib/db.js'
import { logger } from './lib/logger.js'
await db.$connect()
const server = createApp().listen(config.PORT, () =>
  logger.info({ port: config.PORT }, 'BrandMart API started'),
)
server.requestTimeout = 30000
server.headersTimeout = 10000
let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  server.close(async () => {
    await db.$disconnect()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10000).unref()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
