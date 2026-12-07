/**
 * Config normalization shared by the Host half.
 *
 * The Loader hands a row's `config` map through untouched because this bundle
 * intentionally ships no Schemastery schema: an open-source DSH plugin should
 * stay installable without resolving packages from the Harness installation.
 * Defaults therefore live here, and every value is clamped to a safe range.
 */

/** Defaults documented in README.md and the bundle detail page. */
export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  maxMessages: 8,
  maxChars: 3600,
  maxSuggestionChars: 72,
  maxOutputTokens: 512,
  timeoutMs: 15000,
  provider: '',
  model: '',
  reasoningEffort: '',
  debug: false,
})

/**
 * Read one bounded integer from untrusted config.
 * @param {unknown} value - raw value.
 * @param {number} fallback - value used when `value` is not an integer.
 * @param {number} min - inclusive minimum.
 * @param {number} max - inclusive maximum.
 * @returns {number} the bounded integer.
 */
function boundedInteger(value, fallback, min, max) {
  if (!Number.isSafeInteger(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

/**
 * Read one trimmed non-empty string.
 * @param {unknown} value - raw value.
 * @returns {string} the string, or an empty string.
 */
function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Normalize this row's config over the defaults the plugin ships.
 *
 * `provider` and `model` are a pair: a deployment either names both to route
 * predictions independently (for example to a cheaper model), or names neither
 * and the plugin inherits the current Session's route. Naming one silently
 * disables the override instead of failing a working conversation.
 * @param {unknown} config - the Loader row's `config` map.
 * @returns {Readonly<typeof DEFAULT_CONFIG>} normalized settings.
 */
export function normalizeConfig(config) {
  const source = config !== null && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const provider = text(source.provider)
  const model = text(source.model)
  const paired = provider !== '' && model !== ''
  return Object.freeze({
    enabled: source.enabled !== false,
    maxMessages: boundedInteger(source.maxMessages, DEFAULT_CONFIG.maxMessages, 2, 24),
    maxChars: boundedInteger(source.maxChars, DEFAULT_CONFIG.maxChars, 500, 12000),
    maxSuggestionChars: boundedInteger(source.maxSuggestionChars, DEFAULT_CONFIG.maxSuggestionChars, 12, 240),
    maxOutputTokens: boundedInteger(source.maxOutputTokens, DEFAULT_CONFIG.maxOutputTokens, 16, 512),
    timeoutMs: boundedInteger(source.timeoutMs, DEFAULT_CONFIG.timeoutMs, 1000, 30000),
    provider: paired ? provider : '',
    model: paired ? model : '',
    reasoningEffort: text(source.reasoningEffort),
    debug: source.debug === true,
  })
}
