// The work behind POST /api/itinerary-import, with its outside pieces passed in so it can be tested without a network or a login.
// Logs only success or failure, a status and token counts: never the document, the answer, names or the key.
import Anthropic from '@anthropic-ai/sdk'
import { isOps } from '../../auth/roles.js'
import { MAX_BYTES, MAX_TEXT, fileType, fileProblem, looksLike } from './limits.js'
import { extractItinerary, ImportError, DEFAULT_MODEL } from './extract.js'

export const TIMEOUT_MS = 90000
// one call per import: the SDK's automatic retries are turned off
export const createClient = (options = {}) => new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 0, ...options })

async function readInput(request) {
  const contentType = request.headers.get('content-type') || ''
  if (contentType.includes('multipart/form-data')) {
    const file = (await request.formData()).get('file')
    if (!file || typeof file === 'string') throw new ImportError('Choose a file to import.', 400)
    const problem = fileProblem(file)
    if (problem) throw new ImportError(problem, file.size > MAX_BYTES ? 413 : 415)
    const type = fileType(file)
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (!looksLike(type, bytes)) throw new ImportError('That file does not look like what its name says. Use a PDF, PNG, JPG or TXT file.', 415)
    if (type === 'text/plain') return textInput(Buffer.from(bytes).toString('utf8'))
    return { type, bytes }
  }
  if (contentType.includes('application/json')) {
    const body = await request.json().catch(() => null)
    if (body?.batch) return { totals: batchLine(body.batch) }
    return textInput(body?.text)
  }
  throw new ImportError('Paste text or choose a file.', 400)
}
// the totals of a finished batch, for the log: counts only, anything else is dropped
function batchLine(batch) {
  const count = (v) => (Number.isInteger(v) && v >= 0 && v < 1e9 ? v : 0)
  return { documents: count(batch.documents), read: count(batch.read), failed: count(batch.failed), input_tokens: count(batch.input_tokens), output_tokens: count(batch.output_tokens) }
}
function textInput(text) {
  if (typeof text !== 'string' || !text.trim()) throw new ImportError('There is no text to read.', 400)
  if (text.length > MAX_TEXT) throw new ImportError('That text is too long. Paste just the part with the travel details.', 413)
  return { type: 'text/plain', text }
}

function friendly(error) {
  if (error instanceof ImportError) return { status: error.status, message: error.message }
  if (error instanceof Anthropic.APIConnectionTimeoutError) return { status: 504, message: 'Reading the document took too long. Try again.' }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return { status: 503, message: 'Import is not set up correctly: the AI service rejected the key.' }
  if (error instanceof Anthropic.NotFoundError) return { status: 503, message: 'Import is not set up correctly: the AI model name was not found.' }
  if (error instanceof Anthropic.RateLimitError) return { status: 429, message: 'The AI service is busy. Wait a minute and try again.' }
  if (error instanceof Anthropic.BadRequestError) return { status: 422, message: 'The AI service could not read that file. Try another copy, or paste the text.' }
  if (error instanceof Anthropic.APIError) return { status: 502, message: 'The AI service had a problem. Try again in a moment.' }
  return { status: 500, message: 'Import failed. Try again, or enter the trip by hand.' }
}

//   getUser() -> user | null; getRole(userId) -> role | null; env { ANTHROPIC_API_KEY, ITINERARY_MODEL }
// Returns { status, body }.
export async function handleImport(request, { getUser, getRole, env, client = null, log = console.log }) {
  const user = await getUser()
  if (!user) return { status: 401, body: { error: 'Not signed in.' } }
  if (!isOps(await getRole(user.id))) return { status: 403, body: { error: 'You do not have permission to import itineraries.' } }
  const model = env.ITINERARY_MODEL || DEFAULT_MODEL
  try {
    const input = await readInput(request)
    if (input.totals) { log('itinerary import batch', input.totals); return { status: 200, body: { ok: true } } }
    if (!client && !env.ANTHROPIC_API_KEY) return { status: 503, body: { error: 'Import is not set up yet: the ANTHROPIC_API_KEY setting is missing.' } }
    const { extraction, problems, usage } = await extractItinerary({ client: client || createClient(), model, input })
    log('itinerary import ok', { model, ...usage })
    return { status: 200, body: { extraction, problems, usage } }
  } catch (error) {
    const { status, message } = friendly(error)
    log('itinerary import failed', { model, status, api_status: error?.status ?? null, ...(error?.usage || {}) })
    return { status, body: { error: message, ...(error?.usage ? { usage: error.usage } : {}) } }
  }
}
