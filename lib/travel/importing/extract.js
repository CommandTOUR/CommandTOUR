// One model call that reads one document. Server only. The client is passed in so tests never touch the API.
// Nothing here logs the document or the answer.
import { EXTRACTION_SCHEMA, SYSTEM_PROMPT } from './schema.js'
import { validateExtraction } from './validate.js'

export const DEFAULT_MODEL = 'claude-sonnet-5-5'
// models that accept an effort level, and models whose safety refusals can fall back to another model inside the same call
const TAKES_EFFORT = /^claude-(sonnet-5|opus-5|fable-5|haiku-5)/
const TAKES_FALLBACK = /^claude-(sonnet-5-5|opus-5-5|opus-5$|fable-5-[12])/

export class ImportError extends Error {
  constructor(message, status = 502) { super(message); this.status = status }
}

//   input { type: 'application/pdf' | 'image/png' | 'image/jpeg' | 'text/plain', bytes?: Uint8Array, text?: string }
export function documentBlock(input) {
  if (input.type === 'text/plain') return { type: 'document', source: { type: 'text', media_type: 'text/plain', data: input.text ?? Buffer.from(input.bytes).toString('utf8') } }
  const source = { type: 'base64', media_type: input.type, data: Buffer.from(input.bytes).toString('base64') }
  return input.type === 'application/pdf' ? { type: 'document', source } : { type: 'image', source }
}

export function buildRequest(model, input) {
  return {
    model,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    output_config: { ...(TAKES_EFFORT.test(model) ? { effort: 'low' } : {}), format: { type: 'json_schema', schema: EXTRACTION_SCHEMA } },
    messages: [{ role: 'user', content: [documentBlock(input), { type: 'text', text: 'Report what this travel document says.' }] }],
    ...(TAKES_FALLBACK.test(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
  }
}

// Returns { extraction, problems, usage }. Throws ImportError with a message safe to show.
export async function extractItinerary({ client, model = DEFAULT_MODEL, input }) {
  const request = buildRequest(model, input)
  const response = request.betas ? await client.beta.messages.create(request) : await client.messages.create(request)
  const usage = { input_tokens: response.usage?.input_tokens ?? null, output_tokens: response.usage?.output_tokens ?? null }
  const fail = (message) => Object.assign(new ImportError(message), { usage })
  if (response.stop_reason === 'refusal') throw fail('The document could not be read by the AI service. Enter the trip by hand.')
  if (response.stop_reason === 'max_tokens') throw fail('That document is too long to read in one go. Paste just the part with the travel details.')
  const text = (response.content || []).filter(b => b.type === 'text').map(b => b.text).join('')
  let raw
  try { raw = JSON.parse(text) } catch { throw fail('The answer could not be understood. Try again, or enter the trip by hand.') }
  const checked = validateExtraction(raw)
  if (!checked.ok) throw fail('The answer could not be understood. Try again, or enter the trip by hand.')
  return { extraction: checked.value, problems: checked.problems, usage }
}
