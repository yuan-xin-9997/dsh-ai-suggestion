/**
 * Prediction prompt and output hygiene.
 *
 * The model writes one editable draft, never an answer and never a message the
 * user already sent. Keeping this policy in one small module makes the prompt
 * easy to review, diff, and improve in an open-source plugin.
 */

/** Prompt revision mixed into the context fingerprint; bump it with prompt edits. */
export const PROMPT_VERSION = 'composer-prediction/v1'

/** Labels a model sometimes prepends despite the instruction to return text only. */
const LEADING_LABEL = /^(?:assistant|user|suggestion|prediction|next message|next prompt|suggested (?:message|prompt)|建议|推荐|预测|下一句|下一条|用户(?:可能)?(?:会)?(?:说|输入|问)|可能(?:会)?(?:说|输入))\s*[:：\-—]\s*/iu

/** Wrappers stripped only when they enclose the entire line. */
const WRAPPERS = [
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
  ['“', '”'],
  ['‘', '’'],
  ['**', '**'],
  ['*', '*'],
]

/**
 * The system instruction for one prediction.
 * @param {{ maxSuggestionChars: number }} settings - normalized config.
 * @returns {string} the system prompt.
 */
export function buildSystemPrompt(settings) {
  return [
    'You generate one autocomplete prediction for the message box of an AI coding assistant.',
    'The conversation below is the current thread. Predict the single message the USER is most likely to type after the latest assistant reply.',
    'Rules:',
    "- Write from the user's point of view, in the language of the user's most recent message.",
    `- Keep it to one line, at most ${settings.maxSuggestionChars} characters.`,
    '- Be specific to the work: name the file, command, test, or decision that comes next when the conversation makes it clear.',
    '- Prefer a natural follow-up instruction or question. If the assistant asked a question, answer it as the user would.',
    '- Do not summarize or repeat the assistant answer. Do not write as the assistant.',
    '- Do not repeat a message the user already sent.',
    '- Return plain text only: no quotes, no Markdown, no labels such as "Suggestion:".',
    '- If the next message is genuinely unpredictable, return an empty string.',
    'Return only the predicted message text.',
  ].join('\n')
}

/**
 * The user message carrying the transcript as data.
 *
 * JSON framing keeps quoted user text from breaking the surrounding
 * instruction, and the explicit role labels let the model tell the two voices
 * apart without trusting prose delimiters.
 * @param {readonly { role: string, text: string }[]} messages - old to new.
 * @returns {string} the prediction input.
 */
export function buildUserPrompt(messages) {
  return [
    'The thread so far, oldest first:',
    JSON.stringify(messages),
    '',
    'Predict the user\'s next message. Return only that message.',
  ].join('\n')
}

/**
 * Cut at a word or sentence boundary when possible.
 * @param {string} value - text longer than `maxChars`.
 * @param {number} maxChars - maximum length.
 * @returns {string} the shortened text.
 */
function truncateAtBoundary(value, maxChars) {
  if (value.length <= maxChars) return value
  const candidate = value.slice(0, maxChars)
  const boundary = Math.max(
    candidate.lastIndexOf(' '),
    candidate.lastIndexOf('，'),
    candidate.lastIndexOf('。'),
    candidate.lastIndexOf('；'),
    candidate.lastIndexOf('、'),
    candidate.lastIndexOf(','),
    candidate.lastIndexOf('.'),
    candidate.lastIndexOf('!'),
    candidate.lastIndexOf('?'),
  )
  const cut = boundary > Math.floor(maxChars * 0.5) ? candidate.slice(0, boundary) : candidate
  return cut.trimEnd()
}

/**
 * Turn raw model output into one safe composer draft.
 * @param {unknown} raw - model text.
 * @param {number} maxChars - configured length cap.
 * @returns {string} the suggestion, or an empty string.
 */
export function cleanSuggestion(raw, maxChars) {
  if (typeof raw !== 'string') return ''
  let value = raw.replace(/\r\n?/gu, '\n').trim()
  if (value === '') return ''

  // A fenced answer is usually the model ignoring "plain text only".
  value = value.replace(/^```[^\n]*\n?/u, '').replace(/\n?```$/u, '')

  // Models that disregard the one-line rule put the prediction first.
  const line = value.split('\n').map(part => part.trim()).find(part => part !== '') ?? ''
  // Control characters and bidi overrides are never useful in a composer
  // draft, and a bidi run could visually reverse the accepted text.
  value = line
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069\u200B-\u200D\u200E\u200F\uFEFF]+/gu, ' ')
    .replace(/^[-*•]\s+/u, '')
    .replace(LEADING_LABEL, '')
    .trim()
  if (value === '') return ''

  for (const [open, close] of WRAPPERS) {
    if (value.startsWith(open) && value.endsWith(close) && value.length > open.length + close.length) {
      value = value.slice(open.length, value.length - close.length).trim()
      break
    }
  }

  value = value.replace(/\s+/gu, ' ').trim()
  if (value === '' || /^(?:n\/?a|none|null|无|没有)$/iu.test(value)) return ''
  return truncateAtBoundary(value, maxChars)
}

/**
 * Normalize text for duplicate comparison.
 * @param {string} value - raw text.
 * @returns {string} lowercase text without whitespace or punctuation.
 */
function comparable(value) {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

/**
 * Reject a prediction that merely repeats something already in the thread.
 * @param {string} suggestion - cleaned prediction.
 * @param {readonly { role: string, text: string }[]} messages - recent exchange.
 * @returns {boolean} true when the suggestion adds nothing.
 */
export function isRepeatedSuggestion(suggestion, messages) {
  const candidate = comparable(suggestion)
  if (candidate.length === 0) return true
  const recentUsers = messages.filter(message => message.role === 'user').slice(-3)
  if (recentUsers.some(message => comparable(message.text) === candidate)) return true
  const last = messages[messages.length - 1]
  return last !== undefined && last.role === 'assistant' && comparable(last.text) === candidate
}
