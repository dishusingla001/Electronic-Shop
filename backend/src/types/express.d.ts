import type { RoleKey } from '@prisma/client'
declare global {
  namespace Express {
    interface Request {
      requestId: string
      actor?: { id: string; sessionId: string; roles: RoleKey[]; permissions: Set<string> }
    }
  }
}
export {}
