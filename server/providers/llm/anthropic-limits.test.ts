import { describe, it, expect } from 'vitest'
import { ANTHROPIC_MODELS } from '../../../shared/models.js'

describe('ANTHROPIC_MODELS', () => {
  const models = ANTHROPIC_MODELS.flatMap(g => g.models)

  // Forgetting the flag on a new model leaves no output room for its thinking.
  it('marks every Claude 5 model, and no 4.x model, as thinking by default', () => {
    const marked = models.filter(m => m.thinksByDefault).map(m => m.value)
    const claude5 = models.map(m => m.value).filter(v => /^claude-[a-z]+-5(-\d)?$/.test(v))
    expect(claude5.length).toBeGreaterThan(0)
    expect(marked).toEqual(claude5)
  })
})
