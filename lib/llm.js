/**
 * One auxiliary model request for a composer prediction.
 *
 * The prediction is a small, one-line task, so this module asks the route for
 * its cheapest supported reasoning effort unless the deployment pins one. It
 * never records the thread in the Session log: a prediction is a derived cache,
 * not a conversation fact.
 */

import {
  buildSystemPrompt,
  buildUserPrompt,
  cleanSuggestion,
  isRepeatedSuggestion,
} from './prompt.js'

/**
 * Build the abort failure a cancelled request carries.
 * @returns {Error} an AbortError-shaped failure.
 */
function abortFailure() {
  const error = new Error('composer prediction request was aborted')
  error.name = 'AbortError'
  return error
}

/**
 * Turn a provider failure into an ordinary Error carrying its stable code.
 * @param {unknown} failure - `FinishReason` failure payload.
 * @returns {Error} the failure.
 */
function providerFailure(failure) {
  const value = failure !== null && typeof failure === 'object' ? failure : {}
  const error = new Error(typeof value.message === 'string' && value.message !== ''
    ? value.message
    : 'the model route failed the prediction request')
  error.code = typeof value.code === 'string' && value.code !== '' ? value.code : 'LLM_FAILURE'
  return error
}

/**
 * Choose the reasoning effort for one prediction.
 * @param {{ reasoningEffort: string }} settings - normalized config.
 * @returns {(controls: object, model: object) => object} the `prepareCall` configure callback.
 */
function configure(settings) {
  return (controls, model) => {
    if (settings.reasoningEffort !== '') {
      return { ...controls, reasoningEffort: settings.reasoningEffort }
    }
    const least = model?.reasoning?.efforts?.[0]?.id
    return typeof least === 'string' && least !== ''
      ? { ...controls, reasoningEffort: least }
      : controls
  }
}

/**
 * Collect a streamed prediction request into one text value.
 * @param {AsyncIterable<object> | Iterable<object>} chunks - provider chunks.
 * @param {AbortSignal} signal - caller cancellation.
 * @param {{ maxSuggestionChars: number }} settings - normalized config.
 * @returns {Promise<string>} cleaned suggestion text, possibly empty.
 */
async function collect(chunks, signal, settings) {
  let text = ''
  let finish
  for await (const chunk of chunks) {
    signal.throwIfAborted()
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text
      continue
    }
    if (chunk?.type === 'finish') finish = chunk.reason
  }
  signal.throwIfAborted()
  if (finish?.kind === 'error') throw providerFailure(finish.failure)
  if (finish?.kind === 'aborted') throw abortFailure()
  return cleanSuggestion(text, settings.maxSuggestionChars)
}

/**
 * Ask one route for the next user message.
 *
 * `prepareCall` is preferred because it validates the exact model capability,
 * applies adapter defaults, and supplies the same generation `stream` the
 * Agent loop uses. The direct path keeps the plugin working on a composition
 * whose LLM service predates `prepareCall`.
 * @param {object} input - request input.
 * @param {object} input.ctx - Host context carrying `llm`.
 * @param {object} input.settings - normalized config.
 * @param {{ provider: string, model: string }} input.route - resolved model route.
 * @param {readonly { role: string, text: string }[]} input.messages - recent exchange.
 * @param {string} input.sessionId - Session identity stamped on the request.
 * @param {AbortSignal} input.signal - caller cancellation.
 * @returns {Promise<string>} cleaned suggestion text, possibly empty.
 */
export async function generateSuggestion({ ctx, settings, route, messages, sessionId, signal }) {
  const llm = ctx?.llm
  if (llm === undefined || llm === null || typeof llm.stream !== 'function' && typeof llm.prepareCall !== 'function') {
    const error = new Error('the Host llm service is unavailable')
    error.code = 'NO_LLM_SERVICE'
    throw error
  }
  signal.throwIfAborted()

  const system = buildSystemPrompt(settings)
  const user = [{ type: 'text', text: buildUserPrompt(messages) }]

  let chunks
  if (typeof llm.prepareCall === 'function') {
    const call = await llm.prepareCall(
      { provider: route.provider, model: route.model, maxTokens: settings.maxOutputTokens },
      signal,
      configure(settings),
    )
    chunks = call.stream({
      ...call.config,
      system,
      messages: [{ role: 'user', content: user }],
      sessionId,
      signal,
    })
  } else {
    chunks = llm.stream({
      provider: route.provider,
      model: route.model,
      maxTokens: settings.maxOutputTokens,
      ...settings.reasoningEffort === '' ? {} : { reasoningEffort: settings.reasoningEffort },
      system,
      messages: [{ role: 'user', content: user }],
      sessionId,
      signal,
    })
  }

  const suggestion = await collect(chunks, signal, settings)
  if (settings.debug) {
    ctx.logger?.debug?.(`ai-suggestion: produced ${suggestion.length} characters for ${route.provider}/${route.model}`)
  }
  return suggestion === '' || isRepeatedSuggestion(suggestion, messages) ? '' : suggestion
}
