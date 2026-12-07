import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compactText,
  contextVersionOf,
  recentConversation,
  resolveRoute,
  routeFromEvents,
  routeOf,
  textOf,
} from '../lib/context.js'

test('textOf keeps visible text and ignores reasoning and tool calls', () => {
  assert.equal(textOf([
    { type: 'reasoning', text: 'hidden' },
    { type: 'text', text: '第一段' },
    { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{}' },
    { type: 'text', text: '第二段' },
  ]), '第一段\n第二段')
  assert.equal(textOf(undefined), '')
  assert.equal(textOf([{ type: 'text', text: '   ' }]), '')
})

test('compactText collapses whitespace and caps one excerpt', () => {
  assert.equal(compactText('  a\r\n\r\n\r\n b\t c  '), 'a\n\n b c')
  const long = compactText('x'.repeat(2000))
  assert.equal(long.length, 900)
  assert.equal(long.endsWith('…'), true)
})

const human = (text, source = { kind: 'user' }) => ({ role: 'user', source, content: [{ type: 'text', text }] })
const assistant = text => ({ role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text }] })

function event(seq, type, data) {
  return { seq, time: 1_700_000_000_000 + seq, type, data }
}

function conversationLog() {
  return {
    session: { id: 'session-main' },
    events: [
      event(0, 'turn/start', { turn: 1 }),
      event(1, 'user/message', human('file-change notice', { kind: 'file-change' })),
      event(2, 'user/message', human('帮我修一下登录')),
      event(3, 'assistant/message', { message: assistant('好的，改了重试。') }),
      event(4, 'user/message', human('/goal 修好登录')),
      event(5, 'user/message', human('再跑测试')),
      event(6, 'assistant/message', { message: assistant('测试通过。') }),
    ],
  }
}

test('recentConversation keeps human prompts and assistant text in order', () => {
  const messages = recentConversation(conversationLog().events, { maxMessages: 8, maxChars: 3600 })
  assert.deepEqual(messages, [
    { role: 'user', text: '帮我修一下登录' },
    { role: 'assistant', text: '好的，改了重试。' },
    { role: 'user', text: '再跑测试' },
    { role: 'assistant', text: '测试通过。' },
  ])
})

test('recentConversation drops the oldest messages first and keeps the newest under budget', () => {
  const messages = recentConversation(conversationLog().events, { maxMessages: 3, maxChars: 3600 })
  assert.deepEqual(messages.map(message => message.text), ['好的，改了重试。', '再跑测试', '测试通过。'])

  const tight = recentConversation(conversationLog().events, { maxMessages: 8, maxChars: 30 })
  assert.deepEqual(tight, [{ role: 'assistant', text: '测试通过。' }])
})

test('recentConversation tolerates malformed logs', () => {
  assert.deepEqual(recentConversation(undefined, { maxMessages: 8, maxChars: 3600 }), [])
  assert.deepEqual(recentConversation([null, {}, { type: 'assistant/message' }], { maxMessages: 8, maxChars: 3600 }), [])
})

test('routeOf requires both strings', () => {
  assert.deepEqual(routeOf({ provider: 'p', model: 'm' }), { provider: 'p', model: 'm' })
  assert.equal(routeOf({ provider: 'p' }), null)
  assert.equal(routeOf(null), null)
})

test('routeFromEvents reads the latest request header', () => {
  const events = [
    { type: 'request/header', data: { header: { config: { provider: 'old', model: 'old-model' } } } },
    { type: 'user/message', data: human('hi') },
    { type: 'request/header', data: { header: { config: { provider: 'new', model: 'new-model' } } } },
  ]
  assert.deepEqual(routeFromEvents(events), { provider: 'new', model: 'new-model' })
  assert.equal(routeFromEvents([]), null)
})

test('resolveRoute prefers config, then the Session header, then the agent, then defaults', () => {
  const log = { events: [{ type: 'request/header', data: { header: { config: { provider: 'header', model: 'header-model' } } } }] }
  const settings = { provider: '', model: '' }
  assert.deepEqual(resolveRoute({}, 's', log, { provider: 'cfg', model: 'cfg-model' }), { provider: 'cfg', model: 'cfg-model' })
  assert.deepEqual(resolveRoute({}, 's', log, settings), { provider: 'header', model: 'header-model' })

  const agentCtx = {
    get: name => name === 'agents' ? { get: () => ({ options: { provider: 'agent', model: 'agent-model' } }) } : undefined,
  }
  assert.deepEqual(resolveRoute(agentCtx, 's', { events: [] }, settings), { provider: 'agent', model: 'agent-model' })

  const defaultCtx = {
    get: name => name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'default', model: 'default-model' }) } : undefined,
  }
  assert.deepEqual(resolveRoute(defaultCtx, 's', { events: [] }, settings), { provider: 'default', model: 'default-model' })
  assert.equal(resolveRoute({}, 's', { events: [] }, settings), null)
})

test('contextVersionOf is stable, and changes with messages, route, or length cap', () => {
  const base = {
    promptVersion: 'v1',
    messages: [{ role: 'user', text: 'hi' }],
    route: { provider: 'p', model: 'm' },
    maxSuggestionChars: 72,
  }
  const version = contextVersionOf(base)
  assert.equal(version, contextVersionOf(base))
  assert.notEqual(version, contextVersionOf({ ...base, messages: [{ role: 'user', text: 'hello' }] }))
  assert.notEqual(version, contextVersionOf({ ...base, route: { provider: 'p', model: 'other' } }))
  assert.notEqual(version, contextVersionOf({ ...base, maxSuggestionChars: 40 }))
  assert.match(version, /^[A-Za-z0-9_-]{16}$/)
})
