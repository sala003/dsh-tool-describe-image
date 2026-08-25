/**
 * DeepSeek account balance lookup powering the `check_balance` tool and the
 * whale settings panel's balance button. Queries the official
 * `GET {base}/user/balance` endpoint with the same credential the harness
 * itself uses (`DEEPSEEK_API_KEY`), so the number shown reflects the account
 * the active DeepSeek model runs on. Pure parsing is separated from the fetch
 * so the adapter stays unit-testable without network.
 * @module dsh-tool-describe-image/src/deepseek
 */

/** Public DeepSeek API base; override at runtime via $DEEPSEEK_BASE_URL. */
export const DEEPSEEK_PUBLIC_BASE_URL = 'https://api.deepseek.com'

/** One currency bucket returned by `/user/balance`. */
export interface DeepSeekBalanceInfo {
  /** ISO 4217 currency code, e.g. `CNY`. */
  currency: string
  /** Total remaining spendable balance in this currency (decimal string). */
  totalBalance: string
  /** Free-granted (赠送) portion of the balance, when reported. */
  grantedBalance?: string
  /** Topped-up (充值) portion of the balance, when reported. */
  toppedUpBalance?: string
}

/** Parsed result of one `/user/balance` call. */
export interface DeepSeekBalance {
  /** Whether the account can currently make API calls. */
  isAvailable: boolean
  /** Per-currency balance breakdowns (usually a single `CNY` bucket). */
  balances: DeepSeekBalanceInfo[]
}

/** Options for one balance lookup. */
export interface BalanceQueryOptions {
  /** DeepSeek API base URL; defaults to $DEEPSEEK_BASE_URL then the public endpoint. */
  baseUrl?: string
  /** Cooperative timeout budget (ms); defaults to 10000. */
  timeoutMs?: number
}

/** Default cooperative timeout budget for the balance GET (ms). */
export const DEFAULT_BALANCE_TIMEOUT_MS = 10_000

/**
 * Resolve the effective DeepSeek API base URL: an explicit override, else
 * $DEEPSEEK_BASE_URL, else the public endpoint.
 * @param configured - explicit base URL override (plugin config).
 * @returns the base URL (no trailing slash).
 */
export function resolveDeepSeekBaseUrl(configured?: string): string {
  return (configured ?? process.env.DEEPSEEK_BASE_URL ?? DEEPSEEK_PUBLIC_BASE_URL).replace(/\/+$/, '')
}

/**
 * Parse a `/user/balance` response body into the normalized shape. Unrecognized
 * buckets are skipped rather than failing the whole lookup, but a payload that
 * is not an object at all — or carries no `balance_infos` array — throws so a
 * shape change surfaces loudly instead of pretending the account is empty.
 * @param payload - the decoded JSON response body.
 * @returns the normalized balance.
 */
export function parseBalanceResponse(payload: unknown): DeepSeekBalance {
  if (payload === null || typeof payload !== 'object') {
    throw new Error('DeepSeek balance response is not a JSON object')
  }
  const record = payload as Record<string, unknown>
  const raw = record.balance_infos
  if (!Array.isArray(raw)) {
    throw new Error('DeepSeek balance response missing balance_infos array')
  }
  const balances: DeepSeekBalanceInfo[] = []
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue
    const info = entry as Record<string, unknown>
    if (typeof info.currency !== 'string' || info.currency === '') continue
    if (typeof info.total_balance !== 'string' || info.total_balance === '') continue
    balances.push({
      currency: info.currency,
      totalBalance: info.total_balance,
      ...(typeof info.granted_balance === 'string' && info.granted_balance !== '' ? { grantedBalance: info.granted_balance } : {}),
      ...(typeof info.topped_up_balance === 'string' && info.topped_up_balance !== '' ? { toppedUpBalance: info.topped_up_balance } : {}),
    })
  }
  return { isAvailable: record.is_available === true, balances }
}

/**
 * Query the DeepSeek account balance with a Bearer credential. Non-2xx
 * responses throw with the HTTP status so the caller can surface a diagnosable
 * error (invalid key, insufficient balance, rate limit, …). Redirects are
 * rejected because the request carries a credential and must never be
 * forwarded off the configured origin.
 * @param apiKey - DeepSeek Bearer API key (resolved by the caller).
 * @param options - base URL and timeout budget.
 * @param signal - optional abort signal; combined with the cooperative timeout.
 * @returns the normalized balance.
 */
export async function checkDeepSeekBalance(
  apiKey: string,
  options: BalanceQueryOptions = {},
  signal?: AbortSignal,
): Promise<DeepSeekBalance> {
  if (typeof apiKey !== 'string' || apiKey === '') {
    throw new Error('DeepSeek balance check requires a non-empty API key')
  }
  const baseUrl = resolveDeepSeekBaseUrl(options.baseUrl)
  const endpoint = `${baseUrl}/user/balance`
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_BALANCE_TIMEOUT_MS)
  const combined = signal === undefined ? timeoutSignal : AbortSignal.any([signal, timeoutSignal])
  const response = await fetch(endpoint, {
    method: 'GET',
    // Reject redirects: the request carries a Bearer credential and must never
    // be forwarded to another origin.
    redirect: 'error',
    signal: combined,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`DeepSeek balance check failed: HTTP ${response.status}${body ? `: ${body.slice(0, 500)}` : ''}`)
  }
  return parseBalanceResponse(await response.json())
}