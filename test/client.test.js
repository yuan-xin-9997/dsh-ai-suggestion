import assert from 'node:assert/strict'
import test from 'node:test'

/** The definition the browser module table receives from this bundle. */
let captured

/**
 * A React double: enough for registration-time wiring, no rendering.
 * @returns {object} the module table's React.
 */
function fakeReact() {
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    useEffect: () => {},
    useRef: value => ({ current: value }),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
  }
}

test('the browser half registers its dictionaries and composer overlay', async () => {
  globalThis.window = { __ModuleLoader__: { load: definition => { captured = definition } } }
  await import('../client.js')
  assert.notEqual(captured, undefined)
  assert.equal(captured.id, 'dsh-ai-suggestion')

  const plugin = captured.factory(name => {
    assert.equal(name, 'react')
    return fakeReact()
  })
  assert.deepEqual(plugin.inject, ['slots', 'locale'])

  const dictionaries = {}
  const injections = []
  const registrations = []
  const ctx = {
    effect: body => {
      const dispose = body()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    locale: {
      register: (namespace, dicts) => {
        assert.equal(namespace, 'aiSuggestion')
        for (const [locale, dict] of Object.entries(dicts)) dictionaries[locale] = dict
        return () => {}
      },
    },
    slots: {
      inject: (name, callback) => {
        injections.push(name)
        return callback()
      },
      register: (options, component) => {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)

  assert.deepEqual(injections, ['conversation.input.overlay'])
  assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'zh'])
  assert.equal(typeof dictionaries.zh['aria.suggestion'], 'string')
  assert.equal(typeof dictionaries.en['hint.accept'], 'string')

  assert.equal(registrations.length, 1)
  const { options, component } = registrations[0]
  assert.deepEqual(options, {
    name: 'conversation.input.overlay',
    id: 'dsh-ai-suggestion',
    order: 10,
    locale: 'aiSuggestion',
  })
  assert.equal(typeof component, 'function')

  // Render the no-suggestion state: the live region stays mounted, but the
  // visual layer is absent and no request is made.
  const rendered = component({
    sessionId: 'session-1',
    useInput: selector => selector({ draft: '', phase: 'plain', attachmentIds: [] }),
    useSession: selector => selector({ running: false, blank: false, awaitingFirstTurn: false }),
    inputActions: { setDraft() {} },
    t: key => key,
  })
  assert.notEqual(rendered, null)
  const idleChildren = Array.isArray(rendered.children[0]) ? rendered.children[0] : rendered.children
  assert.equal(idleChildren.some(child => child?.props?.className === 'das-layer'), false)
  const idleStatus = idleChildren.find(child => child?.props?.role === 'status')
  assert.equal(idleStatus.children[0], '')

  // With a prediction present, the same component renders the ghost text, the
  // clickable Tab keycap, and an announcement in the persistent live region.
  const suggestionReact = {
    ...fakeReact(),
    useState: () => [{ text: '补一个测试', version: 'v1', sessionId: 'session-1' }, () => {}],
  }
  const suggestionPlugin = captured.factory(name => {
    assert.equal(name, 'react')
    return suggestionReact
  })
  let suggestionRegistration
  suggestionPlugin.apply({
    effect: body => { body(); return () => {} },
    locale: { register: () => () => {} },
    slots: {
      inject: (name, callback) => callback(),
      register: (options, component) => {
        suggestionRegistration = { options, component }
        return () => {}
      },
    },
  })
  let drafted
  const tree = suggestionRegistration.component({
    sessionId: 'session-1',
    useInput: selector => selector({ draft: '', phase: 'plain', attachmentIds: [] }),
    useSession: selector => selector({ running: false, blank: false, awaitingFirstTurn: false }),
    inputActions: { setDraft: value => { drafted = value } },
    t: key => key,
  })
  const children = Array.isArray(tree.children[0]) ? tree.children[0] : tree.children
  const status = children.find(child => child?.props?.role === 'status')
  assert.equal(status.children[0], 'aria.suggestion')
  const layer = children.find(child => child?.props?.className === 'das-layer')
  assert.notEqual(layer, undefined)
  const parts = Array.isArray(layer.children[0]) ? layer.children[0] : layer.children
  const text = parts.find(part => part.props?.className === 'das-text')
  const key = parts.find(part => part.props?.className === 'das-key')
  assert.equal(text.children[0], '补一个测试')
  assert.equal(key.children[0], 'Tab')
  key.props.onClick({ preventDefault() {} })
  assert.equal(drafted, '补一个测试')
})
