import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { parseBody } from '../../src/lib/validation.js'
const schema = z
  .object({
    name: z.string().trim().optional(),
    cost: z.number().default(0),
    active: z.boolean().default(true),
    consent: z.boolean().default(false),
  })
  .strict()
  .partial()
describe('PATCH field presence', () => {
  it('does not apply creation defaults to omitted PATCH fields', () => {
    expect(parseBody(schema, 'patch', { name: ' Changed ' })).toEqual({ name: 'Changed' })
  })
  it('retains creation defaults for POST', () => {
    expect(parseBody(schema, 'post', { name: 'Created' })).toEqual({
      name: 'Created',
      cost: 0,
      active: true,
      consent: false,
    })
  })
  it('keeps explicit zero and false values', () => {
    expect(parseBody(schema, 'patch', { cost: 0, active: false, consent: true })).toEqual({
      cost: 0,
      active: false,
      consent: true,
    })
  })
  it('rejects an empty PATCH and unknown fields', () => {
    expect(() => parseBody(schema, 'patch', {})).toThrow('Supply at least one field')
    expect(() => parseBody(schema, 'patch', { role: 'OWNER' })).toThrow()
  })
})
