/**
 * Browser half of dsh-ai-suggestion.
 *
 * One composer overlay draws the prediction as gray ghost text while the input
 * is empty and the Session is idle. Tab turns it into an editable draft; the
 * keycap is also clickable for pointer users. Escape dismisses it; typing
 * anything hides it. The module never sends a message.
 *
 * The overlay receives the standard Session props from the composer slot
 * (`sessionId`, `useInput`, `useSession`, `inputActions`), so it reads the
 * exact draft state the composer itself renders.
 */

window.__ModuleLoader__.load({
  id: 'dsh-ai-suggestion',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    /** Bundle identity, also the overlay entry id. */
    const ID = 'dsh-ai-suggestion'
    /** Locale namespace owned by this module. */
    const NS = 'aiSuggestion'
    /** Same-origin route family served by the Host half. */
    const API = '/api/dsh-ai-suggestion'
    /** Wait this long after the composer becomes idle before asking the Host. */
    const DEBOUNCE_MS = 900
    /** One retry after a transient transport or 5xx failure. */
    const RETRY_MS = 1400

    const ZH = {
      'aria.suggestion': 'AI 下一句建议：{text}。按 Tab 补全。',
      'hint.accept': '按 Tab 或点击补全',
    }
    const EN = {
      'aria.suggestion': 'AI next-message suggestion: {text}. Press Tab to complete.',
      'hint.accept': 'Press Tab or click to complete',
    }

    const CSS = `
/* The shipped placeholder and the prediction share the same text origin.
   Hide the placeholder only while this card contains a prediction. */
[data-composer-card]:has(.das-layer) [data-composer-placeholder] {
  visibility: hidden;
}
.das-layer {
  position: absolute;
  z-index: 1;
  top: 12px;
  left: 14px;
  right: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
  user-select: none;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
  white-space: nowrap;
  overflow: hidden;
}
.das-text {
  min-width: 0;
  margin-left: 1px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.das-key {
  flex: none;
  margin-left: 6px;
  padding: 0 5px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 4px;
  appearance: none;
  font: inherit;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1);
  pointer-events: auto;
  cursor: pointer;
}
.das-visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
@media (pointer: coarse) {
  .das-layer { display: none; }
}
`

    /** A selector hook for a profile that composes no Session source. */
    const noSession = selector => selector({ running: false, blank: true, awaitingFirstTurn: true })

    /**
     * The ghost-text layer. The live region stays mounted so a new prediction
     * is announced; the visual layer exists only while one is present.
     * @param {object} props - slot props plus the bound locale translator.
     * @returns {object} the persistent status plus the optional visual layer.
     */
    function ComposerPrediction(props) {
      const {
        sessionId, useInput, useSession, inputActions, t,
      } = props
      const translate = typeof t === 'function' ? t : key => key
      const sessionHook = typeof useSession === 'function' ? useSession : noSession
      const draft = useInput(snapshot => snapshot.draft)
      const phase = useInput(snapshot => snapshot.phase)
      const attachmentCount = useInput(snapshot => snapshot.attachmentIds.length)
      const running = sessionHook(snapshot => snapshot.running)
      const blank = sessionHook(snapshot => snapshot.blank)
      const awaitingFirstTurn = sessionHook(snapshot => snapshot.awaitingFirstTurn)

      const [suggestion, setSuggestion] = useState(null)
      const layerRef = useRef(null)
      const dismissedVersion = useRef(null)
      const coarsePointer = typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(pointer: coarse)').matches

      // A new Session starts with a clean dismissal memory.
      useEffect(() => {
        dismissedVersion.current = null
        setSuggestion(null)
      }, [sessionId])

      const eligible = typeof sessionId === 'string'
        && sessionId.length > 0
        && !coarsePointer
        && draft === ''
        && phase === 'plain'
        && attachmentCount === 0
        && running !== true
        && blank !== true
        && awaitingFirstTurn !== true

      // Rendering a suggestion from another Session would put old text under
      // the new composer for one commit; gate both the view and the key handler.
      const visible = suggestion !== null && suggestion.sessionId === sessionId ? suggestion : null
      const announcement = visible === null
        ? ''
        : translate('aria.suggestion', { text: visible.text })

      // Ask the Host only when the composer is empty and the turn has settled.
      // The Host answers from its own cache when the thread is unchanged, so a
      // user who types and clears the draft does not spend another model call.
      useEffect(() => {
        setSuggestion(null)
        if (!eligible) return undefined
        const controller = new AbortController()
        let cancelled = false
        let debounceTimer = null
        let retryTimer = null

        const request = async attempt => {
          try {
            const response = await fetch(API, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId }),
              credentials: 'same-origin',
              signal: controller.signal,
            })
            if (cancelled) return
            if (!response.ok) {
              // A 5xx may be a cold route or a transient provider failure; one
              // retry is cheap. A 4xx will not change by asking again.
              if (response.status >= 500 && attempt === 0) throw new Error('retryable')
              return
            }
            const data = await response.json()
            if (cancelled || data?.ok !== true) return
            if (typeof data.suggestion !== 'string' || data.suggestion.length === 0) return
            const version = typeof data.contextVersion === 'string' && data.contextVersion !== ''
              ? data.contextVersion
              : `text:${data.suggestion}`
            if (dismissedVersion.current !== null && dismissedVersion.current === version) return
            setSuggestion({ text: data.suggestion, version, sessionId })
          } catch (error) {
            if (cancelled || error?.name === 'AbortError') return
            if (attempt === 0) {
              retryTimer = setTimeout(() => {
                retryTimer = null
                void request(1)
              }, RETRY_MS)
              return
            }
            // A prediction is an enhancement: failure leaves the composer
            // exactly as the user left it.
            console.debug?.('[dsh-ai-suggestion]', error)
          }
        }

        debounceTimer = setTimeout(() => {
          debounceTimer = null
          void request(0)
        }, DEBOUNCE_MS)

        return () => {
          cancelled = true
          if (debounceTimer !== null) clearTimeout(debounceTimer)
          if (retryTimer !== null) clearTimeout(retryTimer)
          controller.abort()
        }
      }, [eligible, sessionId])

      const accept = () => {
        if (visible === null) return
        try {
          inputActions.setDraft(visible.text)
          setSuggestion(null)
        } catch (error) {
          console.debug?.('[dsh-ai-suggestion]', error)
        }
      }

      // Tab accepts; Escape dismisses. The listener is active only while the
      // suggestion is visible, and only inside this suggestion's own composer
      // card, so another mounted composer keeps its Tab behavior.
      useEffect(() => {
        if (visible === null || draft !== '') return undefined
        const onKeyDown = event => {
          if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
          if (event.key !== 'Tab' && event.key !== 'Escape') return
          const target = event.target
          if (!(target instanceof HTMLElement) || !target.isContentEditable) return
          const card = layerRef.current === null ? null : layerRef.current.closest('[data-composer-card]')
          if (card === null || !card.contains(target)) return
          if (event.key === 'Escape') {
            dismissedVersion.current = visible.version
            setSuggestion(null)
            return
          }
          event.preventDefault()
          event.stopPropagation()
          accept()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [visible, draft, inputActions, sessionId])

      return h(React.Fragment, null, [
        h('style', { key: 'style' }, CSS),
        h('span', {
          key: 'status',
          className: 'das-visually-hidden',
          role: 'status',
          'aria-live': 'polite',
        }, announcement),
        visible === null ? null : h('div', {
          key: 'layer',
          ref: layerRef,
          className: 'das-layer',
        }, [
          h('span', { key: 'text', className: 'das-text', 'aria-hidden': 'true' }, visible.text),
          h('button', {
            key: 'key',
            type: 'button',
            className: 'das-key',
            tabIndex: -1,
            title: translate('hint.accept'),
            'aria-label': translate('hint.accept'),
            onMouseDown: event => { event.preventDefault() },
            onClick: event => { event.preventDefault(); accept() },
          }, 'Tab'),
        ]),
      ])
    }

    return {
      inject: ['slots', 'locale'],
      /**
       * Register the locale dictionaries and the composer overlay.
       * @param {object} ctx - the browser Cordis root.
       */
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'ai-suggestion: dictionaries')
        ctx.effect(() => ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
          name: 'conversation.input.overlay',
          id: ID,
          order: 10,
          locale: NS,
        }, ComposerPrediction)), 'ai-suggestion: composer overlay')
      },
    }
  },
})
