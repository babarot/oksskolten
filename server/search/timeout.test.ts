import { describe, it, expect } from 'vitest'
import { meiliTaskTimeoutMs } from './sync.js'

describe('meiliTaskTimeoutMs', () => {
  it('defaults to 5 minutes when the variable is missing or blank', () => {
    expect(meiliTaskTimeoutMs(undefined)).toBe(300_000)
    expect(meiliTaskTimeoutMs('')).toBe(300_000)
    expect(meiliTaskTimeoutMs('   ')).toBe(300_000)
  })

  it('reads a positive integer', () => {
    expect(meiliTaskTimeoutMs('900000')).toBe(900_000)
    expect(meiliTaskTimeoutMs(' 900000 ')).toBe(900_000)
  })

  it('keeps the default for zero, negative, and non-integer values', () => {
    expect(meiliTaskTimeoutMs('0')).toBe(300_000)
    expect(meiliTaskTimeoutMs('-1')).toBe(300_000)
    expect(meiliTaskTimeoutMs('1.5')).toBe(300_000)
    expect(meiliTaskTimeoutMs('soon')).toBe(300_000)
  })
})
