import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, inject } from '../index.js'

const MAIN = 'session-main'

function event(seq, type, data) {
  return { seq, time: 1_700_000_000_000 + seq, type, data }
}

function human(text) {
  return { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }
}

function assistant(text) {
  return { message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text }] } }
}

function log({ reply = true } = {}) {
  const events = [
    event(0, 'request/header', { header: { config: { provider: 'header-provider', model: 'header-model' } } }),
    event(1, 'user/message', human('把登录改成可重试的')),
  ]
  if (reply) events.push(event(2, 'assistant/message', assistant('改好了，加了重试。')))
  return { session: { id: MAIN }, events }
}

/**
 * A Host double carrying the services the plugin touches.
 * @param {{ snapshot?: object, text?: string, withDefaults?: boolean }} [options] - overrides.
 */
function createHost({ snapshot = log(), text = '把测试补上', withDefaults = true } = {}) {
  const routes = new Map()
  const calls = []
  const optionsSeen = []
  const ctx = {
    logger: { info() {}, warn() {}, debug() {} },
    effect: body => {
      const dispose = body()
      return () => { if (typeof dispose === 'function') return dispose() }
    },
    connection: {
      fetch: {
        register: route => {
          routes.set(route.path, route)
          return async () => {}
        },
      },
    },
    sessionQuery: {
      async readSession(sessionId) {
        if (sessionId !== MAIN) {
          const error = new Error('missing session')
          error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
          throw error
        }
        return snapshot
      },
    },
    llm: {
      async prepareCall(config, signal, configure) {
        const controls = { provider: config.provider, model: config.model, maxTokens: config.maxTokens }
        const configured = configure(controls, { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } })
        calls.push(configured)
        return {
          config: configured,
          async *stream(options) {
            optionsSeen.push(options)
            signal.throwIfAborted()
            yield { type: 'text-delta', index: 0, text }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
    agentDefaultModel: withDefaults ? { currentSelection: () => ({ provider: 'default-provider', model: 'default-model' }) } : undefined,
    agents: undefined,
    get(name) {
      return this[name]
    },
  }
  apply(ctx, undefined)
  return { routes, calls, optionsSeen, ctx }
}

function post(route, body) {
  return route.fetch(new Request('http://dsh.local/api/dsh-ai-suggestion', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

test('injects the three Host services the route needs', () => {
  assert.deepEqual(inject, ['connection', 'sessionQuery', 'llm'])
})

test('registers the prediction and health routes', () => {
  const { routes } = createHost()
  assert.equal(routes.has('/api/dsh-ai-suggestion'), true)
  assert.equal(routes.has('/api/dsh-ai-suggestion/health'), true)
  assert.deepEqual(routes.get('/api/dsh-ai-suggestion').methods, ['POST'])
  assert.deepEqual(routes.get('/api/dsh-ai-suggestion/health').methods, ['GET'])
})

test('returns a prediction and reuses it for the same context', async () => {
  const { routes, calls, optionsSeen } = createHost({ text: '把测试补上' })
  const route = routes.get('/api/dsh-ai-suggestion')
  const first = await post(route, { sessionId: MAIN })
  const firstBody = await first.json()
  assert.equal(first.status, 200)
  assert.equal(firstBody.ok, true)
  assert.equal(firstBody.suggestion, '把测试补上')
  assert.equal(firstBody.cached, false)
  assert.equal(firstBody.route.provider, 'header-provider')
  assert.equal(firstBody.route.model, 'header-model')
  assert.equal(typeof firstBody.contextVersion, 'string')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].reasoningEffort, 'low')
  assert.match(optionsSeen[0].system, /autocomplete prediction/u)
  assert.match(optionsSeen[0].messages[0].content[0].text, /把登录改成可重试的/u)

  const second = await post(route, { sessionId: MAIN })
  const secondBody = await second.json()
  assert.equal(secondBody.cached, true)
  assert.equal(secondBody.suggestion, '把测试补上')
  assert.equal(calls.length, 1)
})

test('does not predict before an assistant reply', async () => {
  const { routes, calls } = createHost({ snapshot: log({ reply: false }) })
  const response = await post(routes.get('/api/dsh-ai-suggestion'), { sessionId: MAIN })
  const body = await response.json()
  assert.equal(body.suggestion, '')
  assert.equal(body.reason, 'awaiting-assistant')
  assert.equal(calls.length, 0)
})

test('does not predict without a human message', async () => {
  const { routes, calls } = createHost({
    snapshot: { session: { id: MAIN }, events: [event(0, 'request/header', { header: { config: { provider: 'p', model: 'm' } } })] },
  })
  const response = await post(routes.get('/api/dsh-ai-suggestion'), { sessionId: MAIN })
  const body = await response.json()
  assert.equal(body.suggestion, '')
  assert.equal(body.reason, 'no-context')
  assert.equal(calls.length, 0)
})

test('reports a missing route instead of calling a model', async () => {
  const { routes, calls } = createHost({
    snapshot: {
      session: { id: MAIN },
      events: [
        event(1, 'user/message', human('hi')),
        event(2, 'assistant/message', assistant('hello')),
      ],
    },
    withDefaults: false,
  })
  const response = await post(routes.get('/api/dsh-ai-suggestion'), { sessionId: MAIN })
  const body = await response.json()
  assert.equal(response.status, 503)
  assert.equal(body.error.code, 'no-route')
  assert.equal(calls.length, 0)
})

test('a configured route overrides the Session route', async () => {
  const routes = new Map()
  const calls = []
  const ctx = {
    logger: { info() {}, warn() {}, debug() {} },
    effect: body => body(),
    connection: { fetch: { register: route => { routes.set(route.path, route); return async () => {} } } },
    sessionQuery: { readSession: async () => log() },
    llm: {
      async prepareCall(config, signal, configure) {
        calls.push(config)
        return {
          config,
          async *stream() {
            yield { type: 'text-delta', index: 0, text: '好的' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
    get() { return undefined },
  }
  apply(ctx, { provider: 'cfg-provider', model: 'cfg-model' })
  const response = await post(routes.get('/api/dsh-ai-suggestion'), { sessionId: MAIN })
  const body = await response.json()
  assert.equal(body.ok, true)
  assert.equal(body.route.provider, 'cfg-provider')
  assert.equal(body.route.model, 'cfg-model')
  assert.equal(calls[0].provider, 'cfg-provider')
})

test('rejects a missing or malformed body', async () => {
  const { routes } = createHost()
  const route = routes.get('/api/dsh-ai-suggestion')
  const missing = await post(route, {})
  assert.equal(missing.status, 400)
  assert.equal((await missing.json()).error.code, 'invalid-session')

  const malformed = await post(route, '{')
  assert.equal(malformed.status, 400)
  assert.equal((await malformed.json()).error.code, 'invalid-json')

  const array = await post(route, '[]')
  assert.equal(array.status, 400)
  assert.equal((await array.json()).error.code, 'invalid-body')
})

test('maps an unknown Session to 404', async () => {
  const { routes } = createHost()
  const response = await post(routes.get('/api/dsh-ai-suggestion'), { sessionId: 'session-other' })
  assert.equal(response.status, 404)
  assert.equal((await response.json()).error.code, 'no-session')
})

test('the health route reports limits and does not read a Session', async () => {
  const { routes } = createHost()
  const response = await routes.get('/api/dsh-ai-suggestion/health').fetch(
    new Request('http://dsh.local/api/dsh-ai-suggestion/health', { method: 'GET' }),
  )
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.promptVersion, 'composer-prediction/v1')
  assert.equal(body.limits.maxMessages, 8)
  assert.equal(body.limits.timeoutMs, 15000)
})

test('disabled registers nothing', () => {
  const local = new Map()
  apply({
    logger: { info() {}, warn() {}, debug() {} },
    effect: body => body(),
    connection: { fetch: { register: route => { local.set(route.path, route); return async () => {} } } },
    sessionQuery: {},
    llm: {},
    get() { return undefined },
  }, { enabled: false })
  assert.equal(local.size, 0)
})
