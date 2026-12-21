import type { ZodTypeAny } from 'zod'
import { AppError } from './errors.js'

export function parseBody(schema: ZodTypeAny, method: string, input: unknown) {
  const patchObject =
    method === 'patch' && input !== null && typeof input === 'object' && !Array.isArray(input)
  if (patchObject && Object.keys(input).length === 0) {
    throw new AppError(422, 'EMPTY_PATCH', 'Supply at least one field to update.')
  }
  const parsed: unknown = schema.parse(input)
  if (patchObject && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    // Zod 4 evaluates defaults inside optional fields. PATCH must only write supplied keys.
    return Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(input, key)))
  }
  return parsed
}
