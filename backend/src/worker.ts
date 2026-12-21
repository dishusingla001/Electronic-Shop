import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { db } from './lib/db.js'
import { logger } from './lib/logger.js'
import { expireOrders } from './modules/orders/service.js'
import { evaluateAlerts } from './modules/alerts/service.js'
import { runNextJob } from './modules/jobs/service.js'
const workerId = `brandmart:${randomUUID()}`
let stopping = false,
  lastMaintenance = 0
process.on('SIGTERM', () => {
  stopping = true
})
process.on('SIGINT', () => {
  stopping = true
})
await db.$connect()
logger.info({ workerId }, 'BrandMart worker started')
try {
  while (!stopping) {
    try {
      if (Date.now() - lastMaintenance >= 30000) {
        await expireOrders(100)
        await evaluateAlerts()
        await db.rateLimitBucket.deleteMany({
          where: { resetAt: { lt: new Date(Date.now() - 86400000) } },
        })
        lastMaintenance = Date.now()
      }
      let processed = 0
      while (!stopping && processed < 10) {
        const result = await runNextJob(workerId)
        if (!result.claimed) break
        processed++
      }
    } catch (error) {
      logger.error(
        { errorType: error instanceof Error ? error.constructor.name : 'Unknown' },
        'Worker pass failed',
      )
    }
    if (!stopping) await delay(1000)
  }
} finally {
  await db.$disconnect()
  logger.info({ workerId }, 'BrandMart worker stopped')
}
