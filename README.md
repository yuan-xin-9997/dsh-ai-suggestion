# AI Suggestion

**A context-aware prediction of your next message in the DeepSeek Harness composer: gray ghost text, `Tab` to accept, `Esc` to dismiss, and no auto-send.**

A plugin for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH). When a turn has finished and the composer is empty, it asks the model that already serves the conversation for one short next-message prediction and draws it where you are about to type. Accepting it only fills the draft; you still edit and send it yourself.

[中文说明](README.zh.md) · **中文发布：** [按一下 Tab 就能接着聊：DSH 下一句建议插件](https://www.yuan-xin.top/archives/tab-dsh-20261207-3ca6d2)

---

**License:** MIT · **Version:** 1.0.0 · **Tested with:** DSH 0.4.0-rc.1 (macOS, Web profile) · **Platforms:** macOS, Windows, Linux

![Gray ghost text predicts the next message in an empty composer](docs/preview.png)

## Table of contents

- [Why this plugin](#why-this-plugin)
- [Features](#features)
- [Install](#install)
- [Usage](#usage)
- [How it works](#how-it-works)
- [Configuration](#configuration)
- [Privacy and cost](#privacy-and-cost)
- [Compatibility and limits](#compatibility-and-limits)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Related](#related)
- [License](#license)

## Why this plugin

The moment after an agent answers is a small decision point: run the tests, ask for a commit message, tighten the diff, or ask what changed. Most of the time the next message is predictable from the last two, but you still have to type it out. ChatGPT's **Composer Predictions** in the Codex desktop app and Claude Code's **prompt suggestions** both solve this with one gray sentence in the empty composer: `Tab` turns it into an editable draft, and nothing is sent until you say so.

DSH already has the pieces this needs: a real Session log, a composer that exposes its exact draft state, and one model route per conversation. What it did not have was the small prediction layer between them. This plugin adds that layer and keeps it honest:

- It reads the **current thread**, not some separate memory.
- It uses the **same model route** the conversation already uses, unless you configure another one.
- It **caches by context fingerprint**, so a re-render or a cleared draft does not spend another request.
- It **never appends** the prediction to the Session log and **never sends** a message.

The result is meant to feel like a native part of the composer, not a panel, popup, or second chat.

## Features

| Feature | What it does |
| --- | --- |
| **Inline ghost text** | Draws the prediction at the composer's text origin, in the same font and line height as your draft. |
| **Tab or click to accept** | Replaces the empty draft with the prediction. The text stays editable and unsent. |
| **Visible affordance** | A small `Tab` keycap follows the ghost text and is also clickable; gray text alone is easy to mistake for a filled input. |
| **Escape to dismiss** | Hides that prediction until the conversation context changes. |
| **Type to ignore** | Any input hides the prediction immediately; your draft is untouched. |
| **Turn-aware timing** | Appears only after an assistant reply, while the session is idle and the composer is empty. Never on a blank session, before the first turn, or while the agent is running. |
| **Conversation-aware route** | Uses the provider and model recorded by the latest request header; falls back to the agent's creation route, then the profile default. |
| **Optional independent route** | Name both `provider` and `model` in the config to send predictions to a cheaper model. |
| **Context fingerprint cache** | One prediction per exact context; repeated requests are answered from memory. |
| **Native look** | Theme tokens only, so light and dark themes both work without a second stylesheet. |
| **No external service** | The browser calls one same-origin Host route; the Host reads the Session it already owns. |
| **Desktop keyboard first** | The overlay is hidden on coarse-pointer devices, where there is no `Tab` key to accept it. |

### Not after every answer

A prediction is allowed to be empty. The model is instructed to return nothing when the next step is genuinely unpredictable, and the Host also filters a suggestion that merely repeats a recent user message or the last assistant message. The feature should feel occasional and useful, not like a slot machine that always has something to say.

## Install

Requirements: DSH 0.4.0-rc.1 or a later 0.4.x build with the shipped `connection`, `sessionQuery`, and `llm` services. No separate Node.js installation is needed; the plugin runs inside the Harness.

1. Clone this repository:

   ```bash
   git clone https://github.com/yuan-xin-9997/dsh-ai-suggestion.git
   ```

2. In DSH open **Plugins → Add plugin** and choose the cloned directory. The plugin manager installs the bundle into the current profile.
3. Enable the bundle when prompted, then **reload the page** (`Ctrl+R` / `Cmd+R`) so the browser half joins the module graph. The Host half is live as soon as the row is active.
4. Send a message and let the agent finish. With the composer empty, the prediction should appear after a short debounce.

A local checkout can also be installed from the command line:

```bash
dsh plugin --profile <profile> add link:/absolute/path/to/dsh-ai-suggestion
```

## Usage

1. Finish a turn. The agent answers and the session becomes idle.
2. Look at the empty composer. A gray sentence appears with a `Tab` keycap.
3. Press `Tab` (or click the small keycap) to turn it into an editable draft. Edit it, or press Enter to send when you are ready.
4. Press `Esc` to dismiss it, or start typing anything to ignore it.

`Tab` is only intercepted while a prediction is visible and the focused element is the composer's editable surface. Everywhere else it keeps its normal keyboard behavior.

## How it works

![How one prediction travels from the composer to the model and back](docs/flow.png)

The browser never sends the transcript. It sends only `{ sessionId }`; the Host reads the replay-validated Session log through `ctx.sessionQuery.readSession`, keeps recent human messages and assistant text, and resolves the route from the latest `request/header`. The prediction is one auxiliary request through `ctx.llm.prepareCall()`, which validates the exact model capability and applies the adapter's defaults.

The answer is reduced to one line, stripped of labels and wrapping quotes, length-capped, and compared with recent messages to reject a repeat. The Host returns a `contextVersion` fingerprint; the browser remembers a dismissed version and the Host answers the same fingerprint from its in-memory cache.

### Code map

| Path | Role |
| --- | --- |
| `index.js` | Host routes, request validation, context extraction, model call, cache, error mapping. |
| `lib/config.js` | Config normalization and safe bounds. |
| `lib/context.js` | Human/assistant message extraction, model-route resolution, context fingerprint. |
| `lib/prompt.js` | Prediction system prompt, JSON framing, output cleaning, repeat filter. |
| `lib/llm.js` | One auxiliary `prepareCall`/`stream` request with cancellation. |
| `client.js` | Composer overlay, debounce, `Tab`/`Esc`, native theme styling. |
| `locale/en.json`, `locale/zh.json` | Plugin Manager title, description, and detail document. |
| `docs/DETAIL.md`, `docs/DETAIL.zh.md` | In-app bundle detail page. |
| `test/*.test.js` | Host, config, context, prompt, and browser-registration tests. |

## Configuration

The plugin row lives in the profile's `cordis.patch.yml`. A matching override replaces the whole `config` map, so copy every field you still want.

```yaml
- id: ai-suggestion
  name: "dsh-ai-suggestion"
  config:
    enabled: true
    maxMessages: 8
    maxChars: 3600
    maxSuggestionChars: 72
    maxOutputTokens: 512
    timeoutMs: 15000
    # provider: opencode-go
    # model: deepseek-v4.1-flash
    # reasoningEffort: low
    debug: false
```

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Turn predictions off without uninstalling the plugin. |
| `maxMessages` | `8` | Recent human/assistant messages included, oldest dropped first. |
| `maxChars` | `3600` | Character budget for the transcript excerpt. |
| `maxSuggestionChars` | `72` | Hard cap for the predicted text; also part of the cache fingerprint. |
| `maxOutputTokens` | `512` | Output-token cap for the auxiliary request. DeepSeek V4.1 Flash spends a slice of this on reasoning before the visible line. |
| `timeoutMs` | `15000` | End-to-end deadline; a timed-out prediction is silently skipped. |
| `provider`, `model` | unset | Name both to route predictions independently, for example to a cheaper model. Naming one disables the override. |
| `reasoningEffort` | unset | Pin a reasoning effort instead of using the route's cheapest supported one. |
| `debug` | `false` | Log character counts (never the conversation) to the Host logger. |

There is also a small diagnostic route, `GET /api/dsh-ai-suggestion/health`, which reports the active limits and the configured route without reading a Session.

## Privacy and cost

- The conversation excerpt goes only to the model route this Harness already uses. The plugin has no external service, no telemetry, and no analytics.
- The Host does not log message text. `debug` records only the produced character count and the route.
- One prediction per new conversation fingerprint. The same fingerprint is answered from an in-memory cache that is cleared when the Host process exits.
- A prediction consumes one small auxiliary request. Turning `enabled` off removes it entirely.

The prediction is a convenience, not a fact. You are still responsible for what you accept and send.

## Compatibility and limits

- **Tested with DSH 0.4.0-rc.1** on macOS (Web profile). Supports DSH 0.4.x (declared through `engines.dsh` as `^0.4.0-rc.1` in `package.json`). The Host half needs `connection`, `sessionQuery`, and `llm`; the browser half needs `slots` and `locale`. Both are in the standard web and desktop profiles.
- **Standard composer only.** The overlay is positioned at the standard composer's text origin. The shipped composers do not render an `accessory` above the editor; a custom one that does would shift the draft, and the ghost text would need the same offset.
- **One prediction, one line.** The next step is sometimes a paragraph or a file, and the plugin will not try to predict that.
- **No auto-send.** `Tab` calls `inputActions.setDraft()`; it never calls `submit()`.
- **Not guaranteed.** The model may return nothing, time out, or produce a suggestion you do not want. That is expected behavior, not a failure state the UI should shout about.
- **Slash commands are skipped.** A `/goal` line is a command, not a normal prompt.
- **Touch devices hide the overlay.** The feature is built around `Tab`; on a coarse-pointer device the prediction is not requested or drawn.

## Development

The plugin has no runtime dependencies and no build step. Node.js 22+ is enough for the tests.

```bash
cd dsh-ai-suggestion
npm test
# or
node --test test/*.test.js
```

The tests use a Host double for `connection.fetch.register`, `sessionQuery.readSession`, and `llm.prepareCall`, so they exercise the real route, prompt, cache, and error paths without a running Harness or a model call. The browser test executes the actual `client.js` bundle with a React double and asserts the overlay registration and the no-suggestion render.

To iterate on a live installation, install the checkout as a linked bundle, edit the file, and reload the page for the browser half. The Host half reloads with the Loader row; see the DSH plugin documentation for the exact restart behavior.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No prediction appears | Is the composer empty? Has the assistant finished? Is the bundle enabled and the page reloaded? |
| Prediction appears late | The default debounce is 900 ms plus one model request. Raise `timeoutMs` if the provider is slow; lower `maxOutputTokens` for a faster response. |
| Wrong model | The Session's latest `request/header` wins. Name both `provider` and `model` in the plugin config to pin a different route. |
| `Tab` does nothing | The prediction must be visible, and focus must be inside the composer's editable surface. |
| A request fails with 401 | The browser must call the route from the same authenticated DSH origin; opening the API URL directly in a new tab is not the intended path. |
| The detail page shows a metadata error | Reinstall the bundle; `locale/*.json` and `docs/*` must ship together. |

## Related

- [DeepSeek Harness](https://github.com/deepseek-ai) — the host application and plugin APIs.
- [ChatGPT Composer Predictions](https://learn.chatgpt.com/docs/features/composer-predictions) — the behavior this plugin follows: one suggestion in the empty composer, `Tab` accepts it as an editable draft, nothing sends automatically.
- [Claude Code prompt suggestions](https://code.claude.com/docs/en/interactive-mode) — the same interaction in Claude Code; the [inline `Tab` hint issue](https://github.com/anthropics/claude-code/issues/76591) is why this plugin draws a keycap instead of relying on gray text alone.
- [Codex desktop issue #56852](https://github.com/openai/codex/issues/56852) — a request for several selectable predictions; this plugin deliberately ships one.
- [dsh-side-reviewer](https://github.com/yuan-xin-9997/dsh-side-reviewer) — another open-source DSH plugin, and the structure this repository follows.

## License

MIT. See [LICENSE](LICENSE).
