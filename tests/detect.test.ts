import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { chineseVariant, detectByScript, detectLanguage, pickFromModel } from '../src/core/detect'
import { normalizeLanguageTag } from '../src/core/languages'
import type { LanguageDetectionResult } from '../src/types/translator'

describe('normalizeLanguageTag', () => {
  it.each([
    ['en-US', 'en'],
    ['EN', 'en'],
    ['zh', 'zh'],
    ['zh-CN', 'zh'],
    ['zh-Hans', 'zh'],
    ['zh-Hant', 'zh-Hant'],
    ['zh-TW', 'zh-Hant'],
    ['zh-HK', 'zh-Hant'],
    ['zh_HK', 'zh-Hant'],
    ['zh-Hant-HK', 'zh-Hant'],
    ['yue', 'zh-Hant'],
    ['iw', 'he'],
    ['nb', 'no'],
    ['vi', 'vi'],
    ['uk', 'uk'],
    ['pt-BR', 'pt'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeLanguageTag(input)).toBe(expected)
  })

  it.each(['und', '', 'zh-Latn', 'ja-Latn', 'hi-Latn', 'fil', 'fa', 'xx'])('%s → null (not translatable)', (input) => {
    expect(normalizeLanguageTag(input)).toBeNull()
  })
})

describe('chineseVariant', () => {
  it('recognises Traditional', () => expect(chineseVariant('這個問題我們會處理')).toBe('zh-Hant'))
  it('recognises Simplified', () => expect(chineseVariant('这个问题我们会处理')).toBe('zh'))
  it('is undecided on shared characters', () => expect(chineseVariant('中文')).toBeNull())
  it('ignores characters normal in both scripts', () => expect(chineseVariant('批准制度')).toBeNull())
})

describe('detectByScript', () => {
  it('kana means Japanese even with mostly kanji', () => expect(detectByScript('東京都の会議室')).toBe('ja'))
  it('kanji-only text follows a Japanese page hint', () => expect(detectByScript('東京都', ['ja'])).toBe('ja'))
  it('kanji-only text without a hint is Chinese', () => expect(detectByScript('東京都', ['en'])).toMatch(/^zh/))
  it('Traditional Chinese', () => expect(detectByScript('我們這裡說廣東話')).toBe('zh-Hant'))
  it('Simplified Chinese', () => expect(detectByScript('我们这里说普通话')).toBe('zh'))
  it('Korean', () => expect(detectByScript('안녕하세요')).toBe('ko'))
  it('Thai', () => expect(detectByScript('สวัสดีครับ')).toBe('th'))
  it('Greek', () => expect(detectByScript('Καλημέρα')).toBe('el'))
  it('Hebrew', () => expect(detectByScript('שלום')).toBe('he'))
  it('leaves Latin script to the model', () => expect(detectByScript('Bonjour tout le monde')).toBeNull())
  it('leaves Cyrillic to the model', () => expect(detectByScript('Привет')).toBeNull())
  it('mostly-English text with one CJK word is not Chinese', () => expect(detectByScript('I had dim sum (點心) today with friends')).toBeNull())
})

describe('pickFromModel', () => {
  it('takes a confident answer', () => {
    expect(pickFromModel([{ detectedLanguage: 'fr', confidence: 0.92 }]).language).toBe('fr')
  })
  it('returns null for undetermined output instead of guessing English', () => {
    expect(pickFromModel([{ detectedLanguage: 'und', confidence: 0.9 }]).language).toBeNull()
  })
  it('drops unsupported languages and uses the next supported one', () => {
    const r = pickFromModel([
      { detectedLanguage: 'fa', confidence: 0.5 },
      { detectedLanguage: 'ar', confidence: 0.45 },
    ])
    expect(r.language).toBe('ar')
  })
  it('lets a hint break a tie on ambiguous short text', () => {
    const r = pickFromModel(
      [
        { detectedLanguage: 'fr', confidence: 0.45 },
        { detectedLanguage: 'en', confidence: 0.35 },
      ],
      ['en']
    )
    expect(r).toMatchObject({ language: 'en', source: 'hint' })
  })
  it('never lets a hint override a confident result', () => {
    expect(pickFromModel([{ detectedLanguage: 'de', confidence: 0.95 }], ['en']).language).toBe('de')
  })
  it('merges variants that map to the same tag', () => {
    const r = pickFromModel([
      { detectedLanguage: 'zh-TW', confidence: 0.4 },
      { detectedLanguage: 'zh-Hant', confidence: 0.35 },
      { detectedLanguage: 'ja', confidence: 0.25 },
    ])
    expect(r.language).toBe('zh-Hant')
  })
  it('returns null when nothing is plausible', () => {
    expect(pickFromModel([{ detectedLanguage: 'en', confidence: 0.2 }]).language).toBeNull()
  })
})

describe('detectLanguage', () => {
  it('needs no model for script-identifiable text', async () => {
    expect(await detectLanguage('ありがとうございます')).toMatchObject({ language: 'ja', source: 'script' })
  })
  it('returns null for text with no letters', async () => {
    expect((await detectLanguage('123 — !!! https://example.com')).language).toBeNull()
  })
  it('falls back to the first hint when the model is unavailable', async () => {
    expect((await detectLanguage('hello world', { hints: ['en'] })).language).toBe('en')
  })
})

// Must stay after the tests above: the detector is cached for the rest of the file.
describe('detectLanguage with the model', () => {
  let modelOutput: LanguageDetectionResult[] = []
  beforeAll(() => {
    vi.stubGlobal('LanguageDetector', {
      availability: async () => 'available',
      create: async () => ({ detect: async () => modelOutput }),
    })
  })
  afterAll(() => vi.unstubAllGlobals())

  // Roughly what the model gives a lone "genuine": split between English and Italian.
  const genuine = [
    { detectedLanguage: 'it', confidence: 0.38 },
    { detectedLanguage: 'en', confidence: 0.3 },
    { detectedLanguage: 'fr', confidence: 0.12 },
  ]

  it('reads a single unsure English word as English even without an English hint', async () => {
    modelOutput = genuine
    expect(await detectLanguage('genuine', { hints: ['zh-Hant'] })).toMatchObject({ language: 'en', source: 'hint' })
  })
  it("still prefers the user's own languages over the English fallback", async () => {
    modelOutput = genuine
    expect((await detectLanguage('genuine', { hints: ['zh-Hant', 'it'] })).language).toBe('it')
  })
  it('does not override a confident non-English answer on short text', async () => {
    modelOutput = [{ detectedLanguage: 'fr', confidence: 0.9 }, { detectedLanguage: 'en', confidence: 0.05 }]
    expect((await detectLanguage('bonjour', { hints: ['zh-Hant'] })).language).toBe('fr')
  })
  it('does not add the English fallback to longer text', async () => {
    modelOutput = genuine
    expect((await detectLanguage('una frase un po più lunga', { hints: ['zh-Hant'] })).language).toBeNull()
  })
  it('does not add the English fallback to non-Latin text', async () => {
    modelOutput = [{ detectedLanguage: 'ru', confidence: 0.3 }, { detectedLanguage: 'en', confidence: 0.2 }]
    expect((await detectLanguage('Привет', { hints: ['zh-Hant'] })).language).toBeNull()
  })
})
