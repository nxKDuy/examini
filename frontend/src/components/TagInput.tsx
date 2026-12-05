import { useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { t, useT } from '../lib/i18n'

export interface TagState { tone: 'ok' | 'info' | 'error'; text?: string }

/**
 * Many values in one box, Gmail-style: Enter, Tab, comma, semicolon or space turns the text into a tag; pasting a
 * list splits it at once; Backspace on an empty box removes the last tag. Each tag shows its own state (invalid, sent…).
 */
export default function TagInput({ id, values, onChange, split, validate, states, max = 50, placeholder, disabled, describedBy }: {
  id?: string; values: string[]; onChange: (next: string[]) => void; split: (raw: string) => string[]
  validate?: (v: string) => string | null; states?: Record<string, TagState>; max?: number; placeholder?: string; disabled?: boolean; describedBy?: string
}) {
  useT()
  const own = useId(), inputId = id ?? own
  const [text, setText] = useState('')
  const box = useRef<HTMLInputElement>(null)
  function commit(raw: string) {
    const add = split(raw).filter(v => !values.includes(v))
    if (add.length) onChange([...values, ...add].slice(0, max))
    setText('')
  }
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.key === 'Enter' || e.key === ',' || e.key === ';' || (e.key === 'Tab' && text.trim()) || (e.key === ' ' && text.trim())) && !e.nativeEvent.isComposing) {
      if (e.key !== 'Tab' || text.trim()) e.preventDefault()
      commit(text)
    } else if (e.key === 'Backspace' && !text && values.length) {
      onChange(values.slice(0, -1))
    }
  }
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    const raw = e.clipboardData.getData('text')
    if (/[\s,;]/.test(raw.trim())) { e.preventDefault(); commit(text + raw) }
  }
  return (
    <div className="tag-input" data-disabled={disabled || undefined} onClick={() => box.current?.focus()}>
      {values.map(v => {
        const invalid = validate?.(v), st = states?.[v]
        const tone = invalid ? 'error' : st?.tone
        return <span key={v} className="tag" data-tone={tone} title={invalid ?? st?.text}>
          <span className="tag-text">{v}</span>
          {(invalid || st?.text) && <span className="tag-note">{invalid ?? st?.text}</span>}
          {!disabled && <button type="button" className="tag-remove" aria-label={t('Bỏ {0}', { 0: v })} onClick={e => { e.stopPropagation(); onChange(values.filter(x => x !== v)) }}><X size={12} /></button>}
        </span>
      })}
      <input ref={box} id={inputId} className="tag-box" value={text} disabled={disabled || values.length >= max} autoComplete="off" spellCheck={false}
        aria-describedby={describedBy} placeholder={values.length ? '' : placeholder}
        onChange={e => setText(e.target.value)} onKeyDown={key} onPaste={paste} onBlur={() => text.trim() && commit(text)} />
    </div>
  )
}
