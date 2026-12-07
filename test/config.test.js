import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_CONFIG, normalizeConfig } from '../lib/config.js'

test('defaults are stable and frozen', () => {
  const settings = normalizeConfig(undefined)
  assert.deepEqual({ ...settings }, { ...DEFAULT_CONFIG })
  assert.equal(Object.isFrozen(settings), true)
})

test('the enabled flag is the only boolean that disables the plugin', () => {
  assert.equal(normalizeConfig({ enabled: false }).enabled, false)
  assert.equal(normalizeConfig({ enabled: 'false' }).enabled, true)
  assert.equal(normalizeConfig({ enabled: 0 }).enabled, true)
})

test('numeric limits are clamped to safe ranges', () => {
  const small = normalizeConfig({ maxMessages: 1, maxChars: 1, maxSuggestionChars: 1, maxOutputTokens: 1, timeoutMs: 1 })
  assert.deepEqual({
    maxMessages: small.maxMessages,
    maxChars: small.maxChars,
    maxSuggestionChars: small.maxSuggestionChars,
    maxOutputTokens: small.maxOutputTokens,
    timeoutMs: small.timeoutMs,
  }, {
    maxMessages: 2,
    maxChars: 500,
    maxSuggestionChars: 12,
    maxOutputTokens: 16,
    timeoutMs: 1000,
  })

  const large = normalizeConfig({ maxMessages: 100, maxChars: 99999, maxSuggestionChars: 9999, maxOutputTokens: 9999, timeoutMs: 99999 })
  assert.deepEqual({
    maxMessages: large.maxMessages,
    maxChars: large.maxChars,
    maxSuggestionChars: large.maxSuggestionChars,
    maxOutputTokens: large.maxOutputTokens,
    timeoutMs: large.timeoutMs,
  }, {
    maxMessages: 24,
    maxChars: 12000,
    maxSuggestionChars: 240,
    maxOutputTokens: 512,
    timeoutMs: 30000,
  })
})

test('provider and model only take effect as a pair', () => {
  assert.deepEqual(
    { provider: normalizeConfig({ provider: 'p', model: 'm' }).provider, model: normalizeConfig({ provider: 'p', model: 'm' }).model },
    { provider: 'p', model: 'm' },
  )
  assert.equal(normalizeConfig({ provider: 'p' }).provider, '')
  assert.equal(normalizeConfig({ model: 'm' }).model, '')
  assert.equal(normalizeConfig({ provider: '  ', model: ' m ' }).provider, '')
})

test('reasoning effort and debug are trimmed and typed', () => {
  const settings = normalizeConfig({ reasoningEffort: ' low ', debug: true })
  assert.equal(settings.reasoningEffort, 'low')
  assert.equal(settings.debug, true)
  assert.equal(normalizeConfig({ debug: 'yes' }).debug, false)
})
