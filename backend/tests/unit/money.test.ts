import { describe, it, expect } from 'vitest'
import { fingerprint, lineTotals, safeUrl } from '../../src/lib/common.js'
describe('money and input boundaries', () => {
  it('rounds per-line taxes in integer minor units', () => {
    expect(lineTotals(101n, 3, 1800)).toEqual({
      subtotalMinor: 303n,
      taxMinor: 55n,
      totalMinor: 358n,
    })
    expect(lineTotals(1000000000000n, 99, 1800).totalMinor).toBe(116820000000000n)
  })
  it('canonicalizes idempotency payloads', () => {
    expect(fingerprint({ b: 2, a: 1 })).toBe(fingerprint({ a: 1, b: 2 }))
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }))
  })
  it('only records public HTTPS source URLs', () => {
    expect(() => safeUrl('http://localhost/private')).toThrow()
    expect(() => safeUrl('https://127.0.0.1/test')).toThrow()
    expect(() => safeUrl('https://user:pass@example.com')).toThrow()
    expect(safeUrl('https://example.com/news#part')).toBe('https://example.com/news')
  })
})
