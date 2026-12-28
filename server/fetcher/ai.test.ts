import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const { mockGetSetting, mockCreateMessage, mockStreamMessage, mockRequireKey, mockTranslateService } = vi.hoisted(() => ({
  mockGetSetting: vi.fn(),
  mockCreateMessage: vi.fn(),
  mockStreamMessage: vi.fn(),
  mockRequireKey: vi.fn(),
  mockTranslateService: vi.fn(),
}))

vi.mock('../providers/translate/google-translate.js', () => ({
  googleTranslate: (...args: unknown[]) => mockTranslateService('google-translate', ...args),
}))

vi.mock('../providers/translate/deepl.js', () => ({
  deeplTranslate: (...args: unknown[]) => mockTranslateService('deepl', ...args),
}))

vi.mock('../db.js', () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
}))

vi.mock('../providers/llm/index.js', () => ({
  getProvider: () => ({
    name: 'anthropic',
    requireKey: mockRequireKey,
    createMessage: mockCreateMessage,
    streamMessage: mockStreamMessage,
  }),
}))

import {
  detectLanguage,
  summarizeArticle,
  streamSummarizeArticle,
  translateArticle,
  streamTranslateArticle,
} from './ai.js'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetSetting.mockReturnValue(null) // use defaults
})

// ---------------------------------------------------------------------------
// detectLanguage
// ---------------------------------------------------------------------------
describe('detectLanguage', () => {
  it('returns "ja" for Japanese text', () => {
    expect(detectLanguage('これは日本語のテキストです。テストのために書いています。')).toBe('ja')
  })

  it('returns "en" for English text', () => {
    expect(detectLanguage('This is an English text written for testing purposes.')).toBe('en')
  })

  it('returns "en" for empty string', () => {
    expect(detectLanguage('')).toBe('en')
  })

  it('returns "ru" for Russian (Cyrillic) text', () => {
    expect(detectLanguage('Это русский текст, написанный для проверки определения языка.')).toBe('ru')
  })

  it('keeps "en" for English text with a few Cyrillic words', () => {
    const text = 'This English article mentions a Russian word, ' + 'привет, '.repeat(2) + 'x'.repeat(400)
    expect(detectLanguage(text)).toBe('en')
  })

  it('uses only first 1000 chars for detection', () => {
    const ja = 'あ'.repeat(200)
    const en = 'a'.repeat(2000)
    // First 1000 chars: 200 ja + 800 en → 200/1000 = 20% > 10% → "ja"
    expect(detectLanguage(ja + en)).toBe('ja')
  })

  it('returns "en" when CJK ratio is at boundary (<=10%)', () => {
    // 10 CJK chars + 90 ASCII = 10% → not > 10% → "en"
    const text = 'あ'.repeat(10) + 'a'.repeat(90)
    expect(detectLanguage(text)).toBe('en')
  })

  it('returns "ja" when CJK ratio is just above 10%', () => {
    // 11 CJK chars + 89 ASCII = 11% → > 10% → "ja"
    const text = 'あ'.repeat(11) + 'a'.repeat(89)
    expect(detectLanguage(text)).toBe('ja')
  })

  it('detects kanji-heavy text as Japanese', () => {
    expect(detectLanguage('東京都渋谷区で開催されたイベントに参加しました')).toBe('ja')
  })

  it('detects katakana-heavy text as Japanese', () => {
    expect(detectLanguage('プログラミングのテストケースをチェックする')).toBe('ja')
  })

  it('returns "zh" for simplified Chinese text', () => {
    expect(detectLanguage('这是一篇关于人工智能的文章，介绍了最近的研究成果和未来的发展方向。')).toBe('zh')
  })

  it('returns "zh" for traditional Chinese text', () => {
    expect(detectLanguage('這是一篇關於人工智慧的文章，介紹了最近的研究成果和未來的發展方向。')).toBe('zh')
  })

  it('returns "zh" for Chinese text that quotes a few Japanese words', () => {
    const text = '日本辞典出版商三省堂编辑选择的年度词是「ギュられる」。这个词来自网络用语，意思是被紧紧拥抱，最近在年轻人之间非常流行，许多媒体都报道了这个消息，也引起了广泛的讨论。'
    expect(detectLanguage(text)).toBe('zh')
  })

  it('does not count the middle dot as kana', () => {
    expect(detectLanguage('列夫・托尔斯泰和费奥多尔・陀思妥耶夫斯基')).toBe('zh')
  })

  it('returns "ja" for Chinese text that opens with a long Japanese quote', () => {
    const text = 'これはとても長い日本語の引用で、記事の最初に置かれています。' + '这是一篇介绍日本文学的文章。'.repeat(5)
    expect(detectLanguage(text)).toBe('ja')
  })

  it('returns "ja" for Japanese text that quotes Chinese', () => {
    const text = '論語の「學而時習之、不亦説乎。有朋自遠方來、不亦樂乎」という一節は、学ぶことの喜びについて述べたものです。'
    expect(detectLanguage(text)).toBe('ja')
  })

  it('returns "ja" for a list of names and titles with little kana', () => {
    const text = '人事異動（四月一日付）代表取締役社長 山田太郎、常務執行役員 鈴木一郎、経理部長 佐藤花子。いずれも定時株主総会で正式に決定する。'
    expect(detectLanguage(text)).toBe('ja')
  })

  it('returns "zh" for text of kanji only, which cannot be told from Chinese', () => {
    expect(detectLanguage('注目記事')).toBe('zh')
  })

  it('returns "ja" when kana is 10% of kana and kanji, and "zh" just below', () => {
    expect(detectLanguage('の'.repeat(10) + '漢'.repeat(90))).toBe('ja')
    expect(detectLanguage('の'.repeat(9) + '漢'.repeat(91))).toBe('zh')
  })

  it('tells Japanese and Chinese apart in text that is mostly code', () => {
    const code = 'const x = 1;\n'.repeat(10)
    expect(detectLanguage('次のコードを実行すると、結果が表示されます。設定も確認してください。' + code)).toBe('ja')
    expect(detectLanguage('运行下面的代码，就可以看到结果。请同时检查相关的配置文件是否正确。' + code)).toBe('zh')
  })

  it('returns "en" for Chinese text below the 10% CJK ratio', () => {
    expect(detectLanguage('漢'.repeat(10) + 'a'.repeat(90))).toBe('en')
  })
})

// ---------------------------------------------------------------------------
// summarizeArticle
// ---------------------------------------------------------------------------
describe('summarizeArticle', () => {
  it('returns summary with token usage', async () => {
    mockCreateMessage.mockResolvedValue({
      text: '要約テキスト',
      inputTokens: 100,
      outputTokens: 50,
    })

    const result = await summarizeArticle('Article body text')

    expect(result.summary).toBe('要約テキスト')
    expect(result.inputTokens).toBe(100)
    expect(result.outputTokens).toBe(50)
    expect(result.billingMode).toBe('anthropic')
    expect(result.model).toBeDefined()
  })

  it('calls requireKey before making request', async () => {
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await summarizeArticle('text')
    expect(mockRequireKey).toHaveBeenCalled()
  })

  it('uses createMessage (non-streaming)', async () => {
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await summarizeArticle('text')
    expect(mockCreateMessage).toHaveBeenCalled()
    expect(mockStreamMessage).not.toHaveBeenCalled()
  })

  it('passes article text in prompt', async () => {
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await summarizeArticle('My article content here')

    const params = mockCreateMessage.mock.calls[0][0]
    expect(params.messages[0].content).toContain('My article content here')
  })

  it('sets maxTokens to 2048 for summarize', async () => {
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await summarizeArticle('text')

    const params = mockCreateMessage.mock.calls[0][0]
    expect(params.maxTokens).toBe(2048)
  })

  it('uses summary.max_tokens override from settings', async () => {
    mockGetSetting.mockImplementation((key: string) => {
      if (key === 'summary.max_tokens') return '512'
      return null
    })
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await summarizeArticle('text')

    const params = mockCreateMessage.mock.calls[0][0]
    expect(params.maxTokens).toBe(512)
  })

  it('falls back to default when summary.max_tokens is not a positive integer', async () => {
    mockGetSetting.mockImplementation((key: string) => {
      if (key === 'summary.max_tokens') return 'not-a-number'
      return null
    })
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await summarizeArticle('text')

    const params = mockCreateMessage.mock.calls[0][0]
    expect(params.maxTokens).toBe(2048)
  })

  it('uses custom model from settings', async () => {
    mockGetSetting.mockImplementation((key: string) => {
      if (key === 'summary.model') return 'claude-sonnet-4-6'
      return null
    })
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    const result = await summarizeArticle('text')
    expect(result.model).toBe('claude-sonnet-4-6')
  })

  it('propagates provider errors', async () => {
    mockCreateMessage.mockRejectedValue(new Error('API rate limit'))
    await expect(summarizeArticle('text')).rejects.toThrow('API rate limit')
  })

  it('propagates requireKey errors', async () => {
    mockRequireKey.mockImplementation(() => {
      throw new Error('ANTHROPIC_KEY_NOT_SET')
    })
    await expect(summarizeArticle('text')).rejects.toThrow('ANTHROPIC_KEY_NOT_SET')
    mockRequireKey.mockReset()
  })
})

// ---------------------------------------------------------------------------
// streamSummarizeArticle
// ---------------------------------------------------------------------------
describe('streamSummarizeArticle', () => {
  it('uses streamMessage and passes onText callback', async () => {
    mockStreamMessage.mockResolvedValue({ text: 'streamed summary', inputTokens: 10, outputTokens: 5 })

    const deltas: string[] = []
    const result = await streamSummarizeArticle('text', (d) => deltas.push(d))

    expect(result.summary).toBe('streamed summary')
    expect(mockStreamMessage).toHaveBeenCalled()
    expect(mockCreateMessage).not.toHaveBeenCalled()

    // Verify onText was passed through
    const onText = mockStreamMessage.mock.calls[0][1]
    onText('chunk')
    expect(deltas).toEqual(['chunk'])
  })
})

// ---------------------------------------------------------------------------
// translateArticle
// ---------------------------------------------------------------------------
describe('translateArticle', () => {
  it.each(['google-translate', 'deepl'])('passes the given language to %s, whatever the settings say now', async (provider) => {
    mockGetSetting.mockImplementation((key: string) => key === 'translate.provider' ? provider : key === 'translate.target_lang' ? 'zh' : null)
    mockTranslateService.mockResolvedValue({ translatedText: 'ok', characters: 4, monthlyChars: 4 })

    await translateArticle('text', 'ja')
    await streamTranslateArticle('text', 'ja', vi.fn())

    expect(mockTranslateService.mock.calls).toEqual([[provider, 'text', 'ja'], [provider, 'text', 'ja']])
  })

  it('returns fullTextTranslated with token usage', async () => {
    mockCreateMessage.mockResolvedValue({
      text: '翻訳されたテキスト',
      inputTokens: 200,
      outputTokens: 180,
    })

    const result = await translateArticle('English article text', 'ja')

    expect(result.fullTextTranslated).toBe('翻訳されたテキスト')
    expect(result.inputTokens).toBe(200)
    expect(result.outputTokens).toBe(180)
    expect(result.billingMode).toBe('anthropic')
  })

  it('passes article text in translate prompt', async () => {
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await translateArticle('Content to translate', 'ja')

    const params = mockCreateMessage.mock.calls[0][0]
    expect(params.messages[0].content).toContain('Content to translate')
    expect(params.messages[0].content).toContain('Translate the following article into Japanese')
  })

  it('sets maxTokens to 16384 for translate', async () => {
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await translateArticle('text', 'ja')

    const params = mockCreateMessage.mock.calls[0][0]
    expect(params.maxTokens).toBe(16384)
  })

  it('uses translate.max_tokens override from settings', async () => {
    mockGetSetting.mockImplementation((key: string) => {
      if (key === 'translate.max_tokens') return '4096'
      return null
    })
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    await translateArticle('text', 'ja')

    const params = mockCreateMessage.mock.calls[0][0]
    expect(params.maxTokens).toBe(4096)
  })

  it('uses translate-specific settings keys', async () => {
    mockGetSetting.mockImplementation((key: string) => {
      if (key === 'translate.model') return 'gpt-4.1'
      return null
    })
    mockCreateMessage.mockResolvedValue({ text: 'ok', inputTokens: 0, outputTokens: 0 })
    const result = await translateArticle('text', 'ja')
    expect(result.model).toBe('gpt-4.1')
  })
})

// ---------------------------------------------------------------------------
// streamTranslateArticle
// ---------------------------------------------------------------------------
describe('streamTranslateArticle', () => {
  it('uses streamMessage and returns fullTextTranslated', async () => {
    mockStreamMessage.mockResolvedValue({ text: 'ストリーム翻訳', inputTokens: 15, outputTokens: 12 })

    const deltas: string[] = []
    const result = await streamTranslateArticle('text', 'ja', (d) => deltas.push(d))

    expect(result.fullTextTranslated).toBe('ストリーム翻訳')
    expect(mockStreamMessage).toHaveBeenCalled()
    expect(mockCreateMessage).not.toHaveBeenCalled()
  })
})
