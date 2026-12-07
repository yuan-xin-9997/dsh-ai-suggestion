/**
 * Host half of dsh-ai-suggestion.
 *
 * The browser half owns the ghost text and the Tab gesture. This half owns the
 * two capabilities a browser does not have: reading the current Session's log
 * and asking the Harness `llm` service for one auxiliary prediction on the
 * route that conversation already uses.
 *
 * Each prediction is one authenticated POST to `/api/dsh-ai-suggestion`. The
 * body carries only `{ sessionId }`; the transcript never travels from the
 * browser, so the Host can trust the context and cache by an exact fingerprint.
 */

import { normalizeConfig } from './lib/config.js'
import {
  contextVersionOf,
  recentConversation,
  resolveRoute,
} from './lib/context.js'
import { generateSuggestion } from './lib/llm.js'
import { PROMPT_VERSION } from './lib/prompt.js'

/** Authenticated Host route the browser half calls. */
const ROUTE = '/api/dsh-ai-suggestion'

/** Small diagnostic route used by tests and manual verification. */
const HEALTH_ROUTE = '/api/dsh-ai-suggestion/health'

/** Rejected request bodies above this size; the body is only a Session id. */
const MAX_BODY_BYTES = 8 * 1024

/** Predictions kept in the process-local cache, one per Session. */
const CACHE_LIMIT = 64

/** Host services this half cannot work without. */
export const inject = ['connection', 'sessionQuery', 'llm']

/** One typed route failure with an HTTP status and stable code. */
class HttpError extends Error {
  /**
   * @param {number} status - HTTP status.
   * @param {string} code - stable machine code.
   * @param {string} message - diagnostic text.
   */
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

/**
 * Build one JSON response that is never cached by a browser or proxy.
 * @param {object} value - response body.
 * @param {number} [status] - HTTP status.
 * @returns {Response} the response.
 */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}

/**
 * Convert one thrown value into the route's error response.
 * @param {object} ctx - Host context, for logging.
 * @param {() => Promise<Response>} operation - route body.
 * @returns {Promise<Response>} the response.
 */
async function guard(ctx, operation) {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ ok: false, error: { code: error.code, message: error.message } }, error.status)
    }
    ctx.logger?.warn?.(`ai-suggestion: ${error instanceof Error ? error.message : String(error)}`)
    return json({
      ok: false,
      error: { code: 'internal', message: 'the prediction request failed' },
    }, 500)
  }
}

/**
 * Read a JSON request body under a strict size cap.
 * @param {Request} request - the incoming request.
 * @returns {Promise<Record<string, unknown>>} the parsed object.
 */
async function readJson(request) {
  const text = await request.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    throw new HttpError(413, 'body-too-large', 'the request body is too large')
  }
  let value
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new HttpError(400, 'invalid-json', 'the request body is not valid JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid-body', 'the request body must be a JSON object')
  }
  return value
}

/**
 * Read one Session's replay-validated log.
 * @param {object} ctx - Host context.
 * @param {string} sessionId - Session identity.
 * @returns {Promise<object>} the `readSession` snapshot.
 */
async function readSession(ctx, sessionId) {
  const query = ctx.sessionQuery
  if (query === undefined || typeof query.readSession !== 'function') {
    throw new HttpError(503, 'no-session-query', 'the sessionQuery service is unavailable')
  }
  try {
    return await query.readSession(sessionId)
  } catch (error) {
    const code = error !== null && typeof error === 'object' ? error.code : undefined
    if (code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
      throw new HttpError(404, 'no-session', 'the requested Session does not exist')
    }
    throw new HttpError(502, 'session-read-failed', 'the Session log could not be read')
  }
}

/**
 * Ask for one prediction under this plugin's deadline.
 * @param {object} ctx - Host context.
 * @param {object} settings - normalized config.
 * @param {{ provider: string, model: string }} route - resolved model route.
 * @param {readonly object[]} messages - recent exchange.
 * @param {string} sessionId - Session identity stamped on the request.
 * @returns {Promise<string>} suggestion text, possibly empty.
 */
async function predict(ctx, settings, route, messages, sessionId) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), settings.timeoutMs)
  try {
    return await generateSuggestion({
      ctx, settings, route, messages, sessionId, signal: controller.signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new HttpError(504, 'timeout', 'the prediction model did not answer in time')
    }
    const code = typeof error?.code === 'string' && error.code !== '' ? error.code : 'llm-failed'
    throw new HttpError(502, 'llm-failed', `the prediction model failed (${code})`)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Evict the least recently used Session prediction.
 * @param {Map<string, object>} cache - process-local cache.
 */
function trimCache(cache) {
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next()
    if (oldest.done) return
    cache.delete(oldest.value)
  }
}

/**
 * Register the prediction routes.
 * @param {object} ctx - Host context.
 * @param {object} config - this row's config.
 */
export function apply(ctx, config) {
  const settings = normalizeConfig(config)
  if (!settings.enabled) {
    ctx.logger?.info?.('ai-suggestion: disabled by config')
    return
  }
  const register = ctx.connection?.fetch?.register
  if (typeof register !== 'function') {
    ctx.logger?.warn?.('ai-suggestion: the Host connection service exposes no fetch route registry')
    return
  }

  /** @type {Map<string, { version: string, suggestion: string, at: number }>} */
  const cache = new Map()
  /** @type {Map<string, Promise<string>>} */
  const inflight = new Map()

  /**
   * Register one exact route owned by this plugin's context.
   * @param {string} path - absolute path.
   * @param {string[]} methods - accepted methods.
   * @param {(request: Request) => Promise<Response>} handler - route body.
   */
  const registerRoute = (path, methods, handler) => ctx.effect(
    () => register({
      path,
      methods,
      requestBody: 'buffered',
      fetch: request => guard(ctx, () => handler(request)),
    }),
    `ai-suggestion: ${path}`,
  )

  registerRoute(HEALTH_ROUTE, ['GET'], async () => json({
    ok: true,
    enabled: settings.enabled,
    promptVersion: PROMPT_VERSION,
    route: settings.provider === '' ? null : { provider: settings.provider, model: settings.model },
    cacheSize: cache.size,
    limits: {
      maxMessages: settings.maxMessages,
      maxChars: settings.maxChars,
      maxSuggestionChars: settings.maxSuggestionChars,
      maxOutputTokens: settings.maxOutputTokens,
      timeoutMs: settings.timeoutMs,
    },
  }))

  registerRoute(ROUTE, ['POST'], async (request) => {
    const body = await readJson(request)
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
    if (sessionId === '' || sessionId.length > 200) {
      throw new HttpError(400, 'invalid-session', 'sessionId must be a non-empty string')
    }

    const log = await readSession(ctx, sessionId)
    const messages = recentConversation(log.events, settings)
    const route = resolveRoute(ctx, sessionId, log, settings)
    const version = contextVersionOf({
      promptVersion: PROMPT_VERSION,
      messages,
      route,
      maxSuggestionChars: settings.maxSuggestionChars,
    })

    // A prediction belongs after an assistant reply. Sending the first prompt
    // or waiting for the answer must not surface a guessed next instruction.
    if (messages.length === 0) {
      return json({ ok: true, suggestion: '', contextVersion: version, reason: 'no-context' })
    }
    if (messages[messages.length - 1].role !== 'assistant') {
      return json({ ok: true, suggestion: '', contextVersion: version, reason: 'awaiting-assistant' })
    }
    if (route === null) {
      throw new HttpError(503, 'no-route', 'no model route is available yet; send one message first or configure provider and model')
    }

    const cached = cache.get(sessionId)
    if (cached !== undefined && cached.version === version) {
      // Refresh insertion order so the cache behaves least-recently-used.
      cache.delete(sessionId)
      cache.set(sessionId, cached)
      return json({
        ok: true,
        suggestion: cached.suggestion,
        contextVersion: version,
        route,
        cached: true,
      })
    }

    const key = `${sessionId}:${version}`
    let pending = inflight.get(key)
    if (pending === undefined) {
      pending = predict(ctx, settings, route, messages, sessionId)
      inflight.set(key, pending)
      void pending.finally(() => inflight.delete(key)).catch(() => {})
    }
    const suggestion = await pending

    cache.delete(sessionId)
    cache.set(sessionId, { version, suggestion, at: Date.now() })
    trimCache(cache)

    return json({
      ok: true,
      suggestion,
      contextVersion: version,
      route,
      cached: false,
    })
  })
}
