import { Prisma, PrismaClient } from '@prisma/client'
export const db = new PrismaClient()
export type Tx = Prisma.TransactionClient
export async function transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10000,
        timeout: 15000,
      })
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034' &&
        attempt < 4
      ) {
        await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)))
        continue
      }
      throw error
    }
  }
}
