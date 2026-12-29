![Gray ghost text predicts the next message in an empty DeepSeek Harness composer](preview.png)

# AI next-message suggestions

When a turn has finished and the composer is empty, this plugin asks the model that already serves the conversation for one short prediction: what would you type next? The prediction appears as gray ghost text inside the composer, with a small **Tab** keycap. It is a draft suggestion, never a sent message.

## When it appears

- After an assistant reply, while the session is idle.
- Only when the composer is empty, has no attachments, and is in its normal submit phase.
- Never on a blank session, before the first turn, or while the agent is running.
- Not after every answer: the model is allowed to return nothing when the next step is genuinely unpredictable, and repeated predictions are filtered.

## Accept, dismiss, ignore

| Gesture | Result |
| --- | --- |
| **Tab** or the keycap | Replaces the empty draft with the prediction. The text is editable and unsent. |
| **Escape** | Dismisses this prediction for the current conversation context. |
| Type anything | Hides the prediction immediately; your own draft is untouched. |

The inline **Tab** keycap is deliberate: a purely gray sentence looks like pre-filled text, and users who do not already know the gesture press Enter and wonder why nothing happened. The keycap is clickable as well as a hint. The shipped placeholder is hidden while a prediction is shown, so the two lines never overlap. On a coarse-pointer device the overlay is hidden because there is no `Tab` key.

The visual layer is hidden from screen readers; a persistent polite live region announces the suggestion and the Tab gesture. The key handler only accepts inside the composer card that owns this overlay, so a second mounted composer keeps its own `Tab` behavior.

## How it works

1. The browser half registers one entry in `conversation.input.overlay`. It reads the draft and session state through the slot's standard props (`useInput`, `useSession`, `inputActions`).
2. When the composer is idle and empty, it calls the Host route `POST /api/dsh-ai-suggestion` with only the Session id.
3. The Host reads the Session log through `ctx.sessionQuery.readSession`, keeps recent human messages and assistant text, and resolves the route recorded by the latest `request/header` (or this plugin's configured pair, or the profile default).
4. It sends one short auxiliary request through `ctx.llm.prepareCall()` and streams the answer. The request uses the route's cheapest reasoning effort unless `reasoningEffort` pins another.
5. The answer is reduced to one line, stripped of labels and wrapping quotes, length-capped, and compared with recent messages to reject a repeat. The Host caches the result by an exact context fingerprint, so re-rendering or clearing the draft does not spend another call.
6. The browser draws the text at the composer's text origin and listens for Tab/Escape only while it is visible and the focused element is editable.

The transcript never travels from the browser to the Host; the Host reads it from the Session it already owns. The prediction is not appended to the Session log.

## Configuration

The row lives in the profile's `cordis.patch.yml`. A matching override replaces the whole `config` map, so copy every field you still want.

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Turn predictions off without uninstalling the plugin. |
| `maxMessages` | `8` | Recent human/assistant messages included, oldest dropped first. |
| `maxChars` | `3600` | Character budget for the transcript excerpt. |
| `maxSuggestionChars` | `72` | Hard cap for the predicted text; also part of the cache fingerprint. |
| `maxOutputTokens` | `512` | Output-token cap for the auxiliary request. A reasoning route spends part of it before the visible line. |
| `timeoutMs` | `15000` | End-to-end deadline; a timed-out prediction is silently skipped. |
| `provider`, `model` | unset | Name both to route predictions independently, for example to a cheaper model. Naming one disables the override. |
| `reasoningEffort` | unset | Pin a reasoning effort instead of using the route's cheapest. |
| `debug` | `false` | Log character counts (never the conversation) to the Host logger. |

## Privacy and cost

- The conversation excerpt is sent only to the model route this Harness already uses. The plugin has no external service and no telemetry.
- The Host does not log message text. Debug output records only the produced character count and route.
- One prediction per new conversation fingerprint. The same fingerprint is answered from an in-memory cache, cleared when the Host process exits.
- A prediction consumes a small auxiliary request; turning `enabled` off removes it entirely.

## Compatibility and limits

- Tested with DeepSeek Harness 0.4.0-rc.1 on a web profile (macOS). Supports DSH 0.4.x (declared through `engines.dsh` as `^0.4.0-rc.1` in `package.json`). The Host needs `connection`, `sessionQuery`, and `llm`; the browser half needs `slots` and `locale`.
- The overlay is positioned for the standard composer card. The shipped composers do not render an `accessory` above the editor; a custom one that does can shift the draft and therefore the ghost text.
- Tab and the keycap both call `inputActions.setDraft()`; neither calls `submit()`. One prediction at a time, one line. It is a convenience, not a guarantee; the user remains responsible for what they accept and send.
- Tab is ignored while the prediction is hidden or focus is outside the editable composer, so it keeps its normal keyboard behavior elsewhere.
