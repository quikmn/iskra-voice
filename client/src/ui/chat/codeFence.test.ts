import { describe, expect, it } from 'vitest'
import { fenceFor, isCodeBlock, looksLikeCode, splitFences, wrapAsCode } from './codeFence'

// A WoW Edit Mode export has backticks, and runs of them, in the middle.
const LAYOUT = "1 37 0 0 0 7 7 UIParent 0.0 -4.0 -1 ##`$&('% 0 11 1 7 7 UIParent ```0.0 -4.0 -1 ## &('%,# 0 12 1 7 7 UIParent ``"

describe('code fences', () => {
  it('keeps the old three-backtick blocks, languages and unclosed fences', () => {
    expect(splitFences('a ```js\nlet x = 1\n``` b')).toEqual([
      { kind: 'text', text: 'a ' }, { kind: 'code', code: 'let x = 1', language: 'js' }, { kind: 'text', text: ' b' },
    ])
    expect(splitFences('```one line```')).toEqual([{ kind: 'code', code: 'one line', language: '' }])
    expect(splitFences('no close ```here')).toEqual([{ kind: 'text', text: 'no close ```here' }])
    expect(splitFences('```a``` b ```')).toEqual([{ kind: 'code', code: 'a', language: '' }, { kind: 'text', text: ' b ```' }])
  })

  it('closes a fence only with a run of the same length', () => {
    expect(splitFences('````\nx ``` y\n````')).toEqual([{ kind: 'code', code: 'x ``` y', language: '' }])
    expect(splitFences('````\nx `````\n````')).toEqual([{ kind: 'code', code: 'x `````', language: '' }])
  })

  it('wraps text with backticks so it comes back exactly', () => {
    expect(fenceFor('plain')).toBe('```')
    expect(fenceFor(LAYOUT)).toBe('````')
    const wrapped = wrapAsCode(LAYOUT).text
    expect(splitFences(wrapped)).toEqual([{ kind: 'code', code: LAYOUT, language: '' }])
    expect(isCodeBlock(wrapped)).toBe(true)
  })

  it('wraps just a range, on its own lines, and an empty box gets an empty block with the caret inside', () => {
    const text = `my layout: ${LAYOUT} enjoy`
    const start = text.indexOf(LAYOUT)
    const out = wrapAsCode(text, start, start + LAYOUT.length)
    expect(out.text).toBe(`my layout: \n\`\`\`\`\n${LAYOUT}\n\`\`\`\`\n enjoy`)
    expect(splitFences(out.text)[1]).toEqual({ kind: 'code', code: LAYOUT, language: '' })
    expect(wrapAsCode('')).toEqual({ text: '```\n\n```', caret: 4 })
  })

  it('offers a code block for code and data, not for everyday sentences', () => {
    expect(looksLikeCode(LAYOUT)).toBe(true)
    expect(looksLikeCode('function f() {\n  return 1;\n}\nconst x = 2;')).toBe(true)
    expect(looksLikeCode('#$%&!#*_~ 0 1 7 7 UIParent 0.0 -4.0 -1 ## %$#& 1 1 0 2 ##$%')).toBe(true)
    expect(looksLikeCode('Hey, are you coming to the raid tonight? Starts at 8, bring flasks *please*.')).toBe(false)
    expect(looksLikeCode('Look at this https://example.com/some_page_with_underscores it is pretty good')).toBe(false)
    expect(looksLikeCode('short `x`')).toBe(false)
    expect(looksLikeCode('```\nalready a block that is long enough to count here\n```')).toBe(false)
  })
})
