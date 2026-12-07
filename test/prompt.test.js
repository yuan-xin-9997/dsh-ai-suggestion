import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildSystemPrompt,
  buildUserPrompt,
  cleanSuggestion,
  isRepeatedSuggestion,
} from '../lib/prompt.js'

test('the system prompt carries the configured length limit', () => {
  const prompt = buildSystemPrompt({ maxSuggestionChars: 40 })
  assert.match(prompt, /at most 40 characters/u)
  assert.match(prompt, /Return plain text only/u)
  assert.match(prompt, /empty string/u)
})

test('the transcript is framed as JSON data', () => {
  const prompt = buildUserPrompt([
    { role: 'user', text: '改一下登录' },
    { role: 'assistant', text: '改好了。' },
  ])
  assert.match(prompt, /\[\{"role":"user","text":"改一下登录"\}/u)
  assert.match(prompt, /oldest first/u)
})

test('cleanSuggestion strips labels, wrappers, fences, and list markers', () => {
  assert.equal(cleanSuggestion('Suggestion: 把测试补上', 72), '把测试补上')
  assert.equal(cleanSuggestion('下一句：再跑一遍 pnpm test', 72), '再跑一遍 pnpm test')
  assert.equal(cleanSuggestion('"把这段改成一个提交"', 72), '把这段改成一个提交')
  assert.equal(cleanSuggestion('“把这段改成一个提交”', 72), '把这段改成一个提交')
  assert.equal(cleanSuggestion('```\n把测试补上\n```', 72), '把测试补上')
  assert.equal(cleanSuggestion('- 把测试补上', 72), '把测试补上')
  assert.equal(cleanSuggestion('第一条\n第二条', 72), '第一条')
})

test('cleanSuggestion removes control and bidi characters', () => {
  assert.equal(cleanSuggestion('把\u202E测试\u0007补上', 72), '把 测试 补上')
})

test('cleanSuggestion returns empty for non-answers', () => {
  assert.equal(cleanSuggestion('', 72), '')
  assert.equal(cleanSuggestion('   ', 72), '')
  assert.equal(cleanSuggestion('N/A', 72), '')
  assert.equal(cleanSuggestion('无', 72), '')
  assert.equal(cleanSuggestion(undefined, 72), '')
})

test('cleanSuggestion cuts at a boundary instead of mid-word', () => {
  const suggestion = cleanSuggestion('把刚才的改动补一个测试，再跑一遍 pnpm test 确认没有回归', 18)
  assert.equal(suggestion.length <= 18, true)
  assert.equal(suggestion.endsWith('，'), false)
})

test('a prediction that repeats a recent user message is rejected', () => {
  const messages = [
    { role: 'user', text: '再跑一遍测试' },
    { role: 'assistant', text: '已经跑过，全部通过。' },
  ]
  assert.equal(isRepeatedSuggestion('再跑一遍测试', messages), true)
  assert.equal(isRepeatedSuggestion('再跑一遍测试。', messages), true)
  assert.equal(isRepeatedSuggestion('把结果整理成提交说明', messages), false)
  assert.equal(isRepeatedSuggestion('', messages), true)
})

test('a prediction that repeats the last assistant message is rejected', () => {
  const messages = [
    { role: 'user', text: '怎么样' },
    { role: 'assistant', text: '全部通过。' },
  ]
  assert.equal(isRepeatedSuggestion('全部通过', messages), true)
})
