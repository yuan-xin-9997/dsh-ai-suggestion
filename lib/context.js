/**
 * Session-derived context for one prediction.
 *
 * The Host half never trusts a transcript sent by the browser. It reads the
 * live or persisted Session log through `ctx.sessionQuery`, keeps only the
 * messages a human actually typed plus the assistant's visible answer, and
 * derives one short fingerprint that makes the in-memory cache cheap.
 */

import { createHash } from 'node:crypto'

/** Longest single message excerpt sent to the prediction model. */
export const MESSAGE_TEXT_LIMIT = 900

/**
 * Join the text blocks of one message's content.
 * @param {unknown} content - a message `content` array.
 * @returns {string} visible text only; reasoning and tool blocks are ignored.
 */
export function textOf(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text'
      && typeof block.text === 'string' && block.text.trim() !== '') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/**
 * Collapse whitespace and cap one excerpt.
 * @param {string} value - raw text.
 * @returns {string} compact text.
 */
export function compactText(value) {
  const compact = String(value)
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
  return compact.length > MESSAGE_TEXT_LIMIT
    ? `${compact.slice(0, MESSAGE_TEXT_LIMIT - 1).trimEnd()}…`
    : compact
}

/**
 * Extract the recent human/assistant exchange from a raw Session log.
 *
 * Synthetic user-role messages (`agent.inject()`, file-change notices, skill
 * content) are deliberately ignored: the prediction is about what the person
 * would type next, not about the Harness talking to itself. A slash command is
 * also not a normal prompt and is skipped.
 * @param {readonly object[]} events - `sessionQuery.readSession().events`.
 * @param {{ maxMessages: number, maxChars: number }} settings - normalized limits.
 * @returns {Array<{ role: 'user' | 'assistant', text: string }>} oldest first.
 */
export function recentConversation(events, settings) {
  if (!Array.isArray(events)) return []
  const collected = []
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    if (event.type === 'user/message') {
      const data = event.data
      if (data === null || typeof data !== 'object' || data.source?.kind !== 'user') continue
      const text = compactText(textOf(data.content))
      if (text === '' || text.startsWith('/')) continue
      collected.push({ role: 'user', text })
      continue
    }
    if (event.type === 'assistant/message') {
      const text = compactText(textOf(event.data?.message?.content))
      if (text === '') continue
      collected.push({ role: 'assistant', text })
    }
  }
  const selected = collected.slice(-settings.maxMessages)
  const budgeted = []
  let used = 0
  for (let index = selected.length - 1; index >= 0; index -= 1) {
    const message = selected[index]
    const cost = message.role.length + message.text.length + 8
    // Always keep the newest message even when it alone exceeds the budget.
    if (budgeted.length > 0 && used + cost > settings.maxChars) break
    budgeted.push(message)
    used += cost
  }
  budgeted.reverse()
  return budgeted
}

/**
 * Read the exact model route recorded by the latest request header.
 * @param {readonly object[]} events - raw Session events.
 * @returns {{ provider: string, model: string } | null} the route, when one is recorded.
 */
export function routeFromEvents(events) {
  if (!Array.isArray(events)) return null
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'request/header') continue
    const config = event.data?.header?.config
    const route = routeOf(config)
    if (route !== null) return route
  }
  return null
}

/**
 * Validate a provider/model pair.
 * @param {unknown} value - anything carrying `provider` and `model`.
 * @returns {{ provider: string, model: string } | null} the route, or null.
 */
export function routeOf(value) {
  if (value === null || typeof value !== 'object') return null
  const provider = typeof value.provider === 'string' ? value.provider.trim() : ''
  const model = typeof value.model === 'string' ? value.model.trim() : ''
  return provider !== '' && model !== '' ? { provider, model } : null
}

/**
 * Resolve one Cordis service without assuming how the context was built.
 * @param {object} ctx - Host context.
 * @param {string} name - service key.
 * @returns {unknown} the service, or undefined.
 */
function service(ctx, name) {
  try {
    if (typeof ctx.get === 'function') return ctx.get(name)
    return ctx[name]
  } catch (error) {
    return undefined
  }
}

/**
 * Resolve the route a prediction request should use.
 *
 * Order: explicit pair in this plugin's config, the Session's latest
 * `request/header`, the live Agent's creation options, then the profile's
 * default model. The Session route wins over the profile default so a
 * conversation switched to another model predicts with that model.
 * @param {object} ctx - Host context.
 * @param {string} sessionId - the Session to predict for.
 * @param {object} log - `sessionQuery.readSession()` result.
 * @param {{ provider: string, model: string }} settings - normalized config.
 * @returns {{ provider: string, model: string } | null} the route, or null.
 */
export function resolveRoute(ctx, sessionId, log, settings) {
  if (settings.provider !== '' && settings.model !== '') {
    return { provider: settings.provider, model: settings.model }
  }
  const fromHeader = routeFromEvents(log?.events)
  if (fromHeader !== null) return fromHeader

  const agents = service(ctx, 'agents')
  let agent
  try {
    agent = agents?.get?.(sessionId)
  } catch (error) {
    agent = undefined
  }
  const fromOptions = routeOf(agent?.options)
  if (fromOptions !== null) return fromOptions
  try {
    const fromAgentHeader = routeOf(agent?.session?.requestHeader?.()?.config)
    if (fromAgentHeader !== null) return fromAgentHeader
  } catch (error) {
    // A Session that cannot fold its header yet simply falls through.
  }

  const defaults = service(ctx, 'agentDefaultModel')
  try {
    return routeOf(defaults?.currentSelection?.())
  } catch (error) {
    return null
  }
}

/**
 * Fingerprint the exact prediction input.
 *
 * The fingerprint covers the messages, prompt revision, route, and the output
 * length cap. Returning it to the browser lets the client suppress a suggestion
 * the user already dismissed after a re-render, and lets the Host answer a
 * repeated request from cache without another model call.
 * @param {{ promptVersion: string, messages: readonly object[], route: object | null, maxSuggestionChars: number }} input - prediction input.
 * @returns {string} a short, URL-safe fingerprint.
 */
export function contextVersionOf(input) {
  const body = JSON.stringify({
    promptVersion: input.promptVersion,
    messages: input.messages,
    route: input.route === null ? '' : `${input.route.provider}/${input.route.model}`,
    maxSuggestionChars: input.maxSuggestionChars,
  })
  return createHash('sha256').update(body).digest('base64url').slice(0, 16)
}
