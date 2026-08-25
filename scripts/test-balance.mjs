/**
 * Real-API smoke for the DeepSeek balance lookup: queries the official
 * `GET /user/balance` endpoint through the same `checkDeepSeekBalance` path
 * the tool and the whale settings panel use.
 *
 * Usage:
 *   node --experimental-strip-types scripts/test-balance.mjs
 *
 * Environment:
 *   DEEPSEEK_API_KEY   - DeepSeek API key (required)
 *   DEEPSEEK_BASE_URL  - optional base URL override (default https://api.deepseek.com)
 * Plain JS: executed by Node directly.
 */
import { checkDeepSeekBalance } from '../src/deepseek.ts'

const apiKey = process.env.DEEPSEEK_API_KEY
if (!apiKey) {
  console.error('DEEPSEEK_API_KEY is not set — export it first (e.g. $env:DEEPSEEK_API_KEY="sk-...")')
  process.exit(2)
}

const baseUrl = process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com'
console.log(`querying ${baseUrl}/user/balance ...`)

const balance = await checkDeepSeekBalance(apiKey, { baseUrl }, AbortSignal.timeout(15_000))

console.log(`\nis_available: ${balance.isAvailable}`)
for (const b of balance.balances) {
  const parts = [`${b.currency} ${b.totalBalance}`]
  if (b.grantedBalance !== undefined) parts.push(`granted ${b.grantedBalance}`)
  if (b.toppedUpBalance !== undefined) parts.push(`topped-up ${b.toppedUpBalance}`)
  console.log(`balance: ${parts.join(' · ')}`)
}
console.log('BALANCE CHECK PASSED')