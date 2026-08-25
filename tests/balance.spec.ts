import { describe, expect, it, vi } from 'vitest'
import { checkDeepSeekBalance, parseBalanceResponse, resolveDeepSeekBaseUrl } from '../src/deepseek.ts'

describe('parseBalanceResponse', () => {
  it('parses a typical /user/balance payload', () => {
    const result = parseBalanceResponse({
      is_available: true,
      balance_infos: [
        { currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' },
      ],
    })
    expect(result).toEqual({
      isAvailable: true,
      balances: [
        { currency: 'CNY', totalBalance: '110.00', grantedBalance: '10.00', toppedUpBalance: '100.00' },
      ],
    })
  })

  it('omits granted/topped-up buckets when the provider did not report them', () => {
    const result = parseBalanceResponse({ is_available: false, balance_infos: [{ currency: 'USD', total_balance: '5' }] })
    expect(result.isAvailable).toBe(false)
    expect(result.balances).toEqual([{ currency: 'USD', totalBalance: '5' }])
  })

  it('skips malformed buckets but keeps well-formed ones', () => {
    const result = parseBalanceResponse({
      is_available: true,
      balance_infos: [
        { currency: 'CNY', total_balance: '9.9' },
        { currency: '', total_balance: '1' },
        { currency: 'EUR', total_balance: 5 },
        42,
      ],
    })
    expect(result.balances).toEqual([{ currency: 'CNY', totalBalance: '9.9' }])
  })

  it('throws on a non-object payload', () => {
    expect(() => parseBalanceResponse(null)).toThrow(/not a JSON object/)
    expect(() => parseBalanceResponse('nope')).toThrow(/not a JSON object/)
  })

  it('throws when balance_infos is missing', () => {
    expect(() => parseBalanceResponse({ is_available: true })).toThrow(/missing balance_infos/)
  })
})

describe('resolveDeepSeekBaseUrl', () => {
  it('prefers an explicit override, else $DEEPSEEK_BASE_URL, else the public endpoint', () => {
    const previous = process.env.DEEPSEEK_BASE_URL
    try {
      process.env.DEEPSEEK_BASE_URL = 'https://relay.example.com'
      expect(resolveDeepSeekBaseUrl('https://api.deepseek.com/')).toBe('https://api.deepseek.com')
      expect(resolveDeepSeekBaseUrl()).toBe('https://relay.example.com')
      delete process.env.DEEPSEEK_BASE_URL
      expect(resolveDeepSeekBaseUrl()).toBe('https://api.deepseek.com')
    } finally {
      if (previous === undefined) delete process.env.DEEPSEEK_BASE_URL
      else process.env.DEEPSEEK_BASE_URL = previous
    }
  })
})

describe('checkDeepSeekBalance', () => {
  it('GETs baseUrl/user/balance with a Bearer key and parses the payload', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '12.50' }] }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await checkDeepSeekBalance('sk-test', { baseUrl: 'https://api.deepseek.com' })
    expect(result.balances).toEqual([{ currency: 'CNY', totalBalance: '12.50' }])

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.deepseek.com/user/balance')
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    vi.unstubAllGlobals()
  })

  it('collapses a trailing slash on the base URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ is_available: true, balance_infos: [] }) })
    vi.stubGlobal('fetch', fetchMock)

    await checkDeepSeekBalance('sk-test', { baseUrl: 'https://api.deepseek.com/' })
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://api.deepseek.com/user/balance')
    vi.unstubAllGlobals()
  })

  it('throws on a non-2xx response with status detail', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => 'bad key' })
    vi.stubGlobal('fetch', fetchMock)

    await expect(checkDeepSeekBalance('sk-x', { baseUrl: 'https://api.deepseek.com' }))
      .rejects.toThrow('DeepSeek balance check failed: HTTP 401')
    vi.unstubAllGlobals()
  })

  it('throws on an empty API key', async () => {
    await expect(checkDeepSeekBalance('', { baseUrl: 'https://api.deepseek.com' }))
      .rejects.toThrow(/non-empty API key/)
  })
})