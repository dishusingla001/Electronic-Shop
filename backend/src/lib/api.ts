import { buildOpenApi } from './openapi-builder.js'
import type { RequestHandler, Router } from 'express'
import type { ZodTypeAny } from 'zod'
import { authenticate, requirePermission } from '../modules/auth/security.js'
import { parseBody } from './validation.js'
export interface RouteSpec {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete'
  path: string
  summary: string
  tag: string
  auth?: boolean
  permission?: string
  body?: ZodTypeAny
  query?: ZodTypeAny
  status?: number
}
export const definitions: RouteSpec[] = []
export function endpoint(router: Router, spec: RouteSpec, handler: RequestHandler) {
  definitions.push(spec)
  const middleware: RequestHandler[] = []
  if (spec.auth || spec.permission) middleware.push(authenticate)
  if (spec.permission) middleware.push(requirePermission(spec.permission))
  if (spec.body)
    middleware.push((req, _res, next) => {
      req.body = parseBody(spec.body!, spec.method, req.body)
      next()
    })
  router[spec.method](spec.path, ...middleware, handler)
}

export function openApi() {
  return buildOpenApi(definitions)
}
