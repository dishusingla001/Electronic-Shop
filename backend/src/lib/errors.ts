import type { ErrorRequestHandler } from 'express'
import { Prisma } from '@prisma/client'
import { ZodError } from 'zod'
import { logger } from './logger.js'
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message)
  }
}
export function fail(status: number, code: string, message: string): never {
  throw new AppError(status, code, message)
}
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  let status = 500,
    code = 'INTERNAL_ERROR',
    message = 'The request could not be completed.',
    details: unknown
  if (error instanceof AppError) {
    ;({ status, code, message, details } = error)
  } else if (error instanceof ZodError) {
    status = 422
    code = 'VALIDATION_ERROR'
    message = 'Check the request fields.'
    details = error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
  } else if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      status = 409
      code = 'CONFLICT'
      message = 'A record with these identifiers already exists.'
    } else if (['P2025', 'P2003'].includes(error.code)) {
      status = error.code === 'P2025' ? 404 : 409
      code = error.code === 'P2025' ? 'NOT_FOUND' : 'REFERENCE_CONFLICT'
      message = 'The referenced record is missing or is still in use.'
    } else if (error.code === 'P2034') {
      status = 409
      code = 'CONCURRENT_UPDATE'
      message = 'A concurrent update interrupted the request. Retry using the same idempotency key.'
    }
  } else if (error?.type === 'entity.parse.failed') {
    status = 400
    code = 'INVALID_JSON'
    message = 'The request body is not valid JSON.'
  } else if (error?.type === 'entity.too.large') {
    status = 413
    code = 'BODY_TOO_LARGE'
    message = 'The request body is too large.'
  }
  if (status >= 500)
    logger.error(
      { requestId: req.requestId, errorType: error?.constructor?.name },
      'Request failed',
    )
  res
    .status(status)
    .json({ error: { code, message, ...(details ? { details } : {}), requestId: req.requestId } })
}
