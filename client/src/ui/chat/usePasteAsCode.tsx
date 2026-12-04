// Code blocks from the composer without typing backticks: the "+" menu's "Code block", and after pasting something
// that formatting would change (an addon export string, code), a bar that offers to put just that in a code block.
import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Close } from '../icons'
import { isCodeBlock, looksLikeCode, wrapAsCode } from './codeFence'

export function usePasteAsCode(text: string, setText: (text: string) => void, box: RefObject<HTMLTextAreaElement | null>) {
  const { t } = useTranslation()
  const [pasted, setPasted] = useState<string | null>(null)

  const place = (next: { text: string; caret: number }) => {
    setText(next.text)
    setPasted(null)
    // After React has the new value: back in the box, caret after the block (or inside an empty one).
    requestAnimationFrame(() => {
      const el = box.current
      if (!el) return
      el.focus()
      el.setSelectionRange(next.caret, next.caret)
    })
  }

  /** The "+" menu: the selection if there is one, otherwise everything typed (or an empty block). */
  const wrap = () => {
    const el = box.current
    const start = el?.selectionStart ?? 0
    const end = el?.selectionEnd ?? 0
    if (start !== end) place(wrapAsCode(text, start, end))
    else if (!isCodeBlock(text)) place(wrapAsCode(text))
  }

  /** Call from onPaste with the clipboard text (the box hasn't changed yet). */
  const onPaste = (clip: string) => setPasted(looksLikeCode(clip) ? clip.replace(/\r\n?/g, '\n') : null)

  const at = pasted ? text.lastIndexOf(pasted.replace(/^\n+|\n+$/g, '')) : -1
  const bar = pasted && at >= 0 && !isCodeBlock(text) ? (
    <div className="queued-send paste-code" role="status">
      <span>{t('chat.composer.pasteCodeHint')}</span>
      <span className="paste-code-actions">
        <button className="link" onClick={() => place(wrapAsCode(text, at, at + pasted.replace(/^\n+|\n+$/g, '').length))}>
          {t('chat.composer.pasteCodeWrap')}
        </button>
        <button className="icon-button small" onClick={() => setPasted(null)} aria-label={t('chat.composer.pasteCodeDismiss')} title={t('chat.composer.pasteCodeDismiss')}>
          <Close size={14} />
        </button>
      </span>
    </div>
  ) : null

  return { wrap, onPaste, bar, reset: () => setPasted(null) }
}
