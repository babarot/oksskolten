import { ANTHROPIC_MODELS } from '../../../shared/models.js'

/** Room for thinking on top of the answer, since max_tokens limits the two together. */
const THINKING_HEADROOM_TOKENS = 16384
/** The output limit of every model that thinks by default. */
const MAX_OUTPUT_TOKENS = 128000

const THINKING_MODELS = new Set(
  ANTHROPIC_MODELS.flatMap(g => g.models).filter(m => m.thinksByDefault).map(m => m.value),
)

export function thinksByDefault(model: string): boolean {
  return THINKING_MODELS.has(model)
}

/** The max_tokens to send so that an answer of up to `answerTokens` fits. */
export function resolveMaxOutputTokens(model: string, answerTokens: number): number {
  if (!thinksByDefault(model)) return answerTokens
  return Math.min(answerTokens + THINKING_HEADROOM_TOKENS, MAX_OUTPUT_TOKENS)
}
