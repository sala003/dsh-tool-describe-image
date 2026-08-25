/**
 * Model-facing `describe_image` tool plus a loopback RPC channel for the
 * browser half: reads an image (through `ctx.fs` for the tool, through the
 * paste payload for the RPC), sends it to any OpenAI-compatible vision
 * endpoint (baseUrl + apiKey + model all user-configurable), and returns the
 * model's response so a text-only route (e.g. DeepSeek) can understand image
 * content. Output format is user-selectable: plain text description or
 * structured HTML. Also surface the DeepSeek account state the harness runs
 * on: a `check_balance` tool and a balance RPC endpoint both query the
 * official `GET /user/balance` with the shared `DEEPSEEK_API_KEY` credential.
 *
 * Zero native changes: everything rides public extension points
 * (ctx.tools, ctx.connection.rpc, ctx.credentials, ctx.settings).
 * @module dsh-tool-describe-image
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { settingsNamespace } from '@deepseek-ai/dsh-settings'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { describeImage, detectMediaType, type VisionOutputFormat } from './vision-client.ts'
import { checkDeepSeekBalance } from './deepseek.ts'
import {
  RPC_CHANNEL,
  RPC_ENDPOINT_BALANCE,
  RPC_ENDPOINT_DESCRIBE,
  RPC_ENDPOINT_GET_CONFIG,
  RPC_ENDPOINT_SET_CONFIG,
  RPC_ENDPOINT_TEST,
  type BalanceRpcValue,
  type DescribeImageRpcPayload,
  type DescribeImageRpcValue,
  type GetConfigRpcValue,
  type SetConfigRpcPayload,
  type TestRpcValue,
} from './rpc-contract.ts'

export {
  RPC_CHANNEL,
  RPC_ENDPOINT_BALANCE,
  RPC_ENDPOINT_DESCRIBE,
  RPC_ENDPOINT_GET_CONFIG,
  RPC_ENDPOINT_SET_CONFIG,
  RPC_ENDPOINT_TEST,
} from './rpc-contract.ts'
export type {
  BalanceInfoRpcValue,
  BalanceRpcValue,
  DescribeImageRpcPayload,
  DescribeImageRpcValue,
  GetConfigRpcValue,
  SetConfigRpcPayload,
  TestRpcValue,
} from './rpc-contract.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'describe-image'

/** Services required by the tool (the RPC channel opts into connection lazily). */
export const inject = ['tools', 'fs']

/** Default cap on one image read (bytes). Vision providers accept large base64 images; 8 MiB is generous. */
export const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024

/** Default cooperative HTTP timeout budget (ms). */
export const DEFAULT_TIMEOUT_MS = 60_000

/** Default instruction sent alongside the image. */
export const DEFAULT_PROMPT = '请详细描述这张图片的内容，包括主体、场景、文字和布局。'

/** Default OpenAI-compatible base URL: DashScope compatible-mode. */
export const DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'

/** Default model id. */
export const DEFAULT_MODEL = 'qwen-vl-plus'

/** Credential reference holding the vision API key (survives restarts, env fallback). */
export const KEY_CREDENTIAL_REF = credentialRef('DASHSCOPE_API_KEY')

/** Credential reference for the DeepSeek account the harness runs on. */
export const DEEPSEEK_KEY_CREDENTIAL_REF = credentialRef('DEEPSEEK_API_KEY')

/** Settings namespace for user-configurable vision preferences. */
export const SETTINGS_NS = settingsNamespace('describe-image')

/** Settings schema: user overrides for baseUrl / model / prompt / outputFormat. */
export const SettingsSchema = z.object({
  baseUrl: z.string(),
  model: z.string(),
  prompt: z.string(),
  outputFormat: z.union([z.const('text'), z.const('html')]),
  /** Whale buddy resting position (window-relative pixels). */
  petX: z.number(),
  petY: z.number(),
})

/** User-configurable vision preferences, resolved from settings (or defaults). */
export interface UserPrefs {
  baseUrl: string
  model: string
  prompt: string
  outputFormat: VisionOutputFormat
  /** Whale buddy resting position (window-relative pixels). */
  petX?: number
  petY?: number
}

/** One registered settings scope for the describe-image namespace (lazily resolved). */
type SettingsScopeHandle = ReturnType<Context['settings']['register']> extends infer _ ? import('@deepseek-ai/dsh-settings').SettingsScope<UserPrefs> : never

/** Plugin config (cordis.yml): optional static overrides. */
export interface Config {
  /** API key. Priority: config > env DASHSCOPE_API_KEY > credential store. */
  apiKey?: string
  /** Model id. Defaults to `qwen-vl-plus`. */
  model?: string
  /** OpenAI-compatible base URL. Defaults to DashScope compatible-mode. */
  baseUrl?: string
  /** Instruction sent alongside the image. */
  prompt?: string
  /** Output format: `text` or `html`. Defaults to `text`. */
  outputFormat?: VisionOutputFormat
  /** Cap on one image read (bytes). Defaults to 8 MiB. */
  maxImageBytes?: number
  /** Cooperative HTTP timeout budget (ms). Defaults to 60000. */
  timeoutMs?: number
  /** DeepSeek API key override. Priority: config > env DEEPSEEK_API_KEY > credential store. */
  deepseekApiKey?: string
  /** DeepSeek API base URL. Defaults to $DEEPSEEK_BASE_URL then https://api.deepseek.com. */
  deepseekBaseUrl?: string
}

export const Config: z<Config> = z.object({
  apiKey: z.string(),
  model: z.string().default(DEFAULT_MODEL),
  baseUrl: z.string().default(DEFAULT_BASE_URL),
  prompt: z.string().default(DEFAULT_PROMPT),
  outputFormat: z.union([z.const('text'), z.const('html')]).default('text'),
  maxImageBytes: z.number().default(DEFAULT_MAX_IMAGE_BYTES),
  timeoutMs: z.number().default(DEFAULT_TIMEOUT_MS),
  deepseekApiKey: z.string(),
  deepseekBaseUrl: z.string(),
})

/** Complete config after schemastery applies every field default. */
type ResolvedConfig = Required<Config>

/** Resolved runtime settings shared by the tool and the RPC handler. */
export interface ResolvedSettings {
  apiKey: string
  model: string
  baseUrl: string
  prompt: string
  outputFormat: VisionOutputFormat
  timeoutMs: number
}

/** Resolve the current API key: config > env > credential store. */
async function resolveApiKey(
  configKey: string | undefined,
  credentials: Context['credentials'] | undefined,
): Promise<string | undefined> {
  if (configKey !== undefined && configKey !== '') return configKey
  const fromEnv = process.env.DASHSCOPE_API_KEY
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  if (credentials !== undefined) {
    const hit = await credentials.resolve(KEY_CREDENTIAL_REF)
    if (hit !== undefined) return hit.value
  }
  return undefined
}

/** Resolve the DeepSeek API key: config > env DEEPSEEK_API_KEY > credential store. */
async function resolveDeepSeekApiKey(
  configKey: string | undefined,
  credentials: Context['credentials'] | undefined,
): Promise<string | undefined> {
  if (configKey !== undefined && configKey !== '') return configKey
  const fromEnv = process.env.DEEPSEEK_API_KEY
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  if (credentials !== undefined) {
    const hit = await credentials.resolve(DEEPSEEK_KEY_CREDENTIAL_REF)
    if (hit !== undefined) return hit.value
  }
  return undefined
}

/** Resolve user preferences: settings overrides > config > defaults. */
function resolvePrefs(
  scope: SettingsScopeHandle | undefined,
  resolved: ResolvedConfig,
): UserPrefs {
  const stored = scope?.get()
  return {
    baseUrl: stored?.baseUrl || resolved.baseUrl,
    model: stored?.model || resolved.model,
    prompt: stored?.prompt || resolved.prompt,
    outputFormat: stored?.outputFormat ?? resolved.outputFormat,
  }
}

/** Build full runtime settings for one describe call (per-call resolution). */
async function buildSettings(
  configKey: string | undefined,
  credentials: Context['credentials'] | undefined,
  scope: SettingsScopeHandle | undefined,
  resolved: ResolvedConfig,
): Promise<ResolvedSettings> {
  const apiKey = await resolveApiKey(configKey, credentials)
  if (apiKey === undefined) {
    throw new Error('未配置视觉模型 API Key；点击右下角鲸鱼娘打开设置，或在环境变量中设置 DASHSCOPE_API_KEY')
  }
  const prefs = resolvePrefs(scope, resolved)
  return { apiKey, ...prefs, timeoutMs: resolved.timeoutMs }
}

/**
 * Describe one base64 image payload through the configured vision endpoint,
 * returning the RPC result shape. Throws are converted to `{ ok: false }`
 * errors by the caller.
 * @param payload - the decoded RPC payload.
 * @param settings - resolved runtime settings.
 * @param signal - abort signal for the HTTP call.
 * @returns the RPC success value.
 */
export async function describeImageRpc(
  payload: DescribeImageRpcPayload,
  settings: ResolvedSettings,
  signal: AbortSignal,
): Promise<DescribeImageRpcValue> {
  if (typeof payload.data !== 'string' || payload.data === '') {
    throw new Error('describe-image: RPC payload.data must be a non-empty base64 string')
  }
  const bytes = Buffer.from(payload.data, 'base64')
  const mediaType = detectMediaType(bytes)
  if (!mediaType) {
    throw new Error('describe-image: unsupported image bytes; describe_image accepts PNG/JPEG/WebP/GIF')
  }
  const result = await describeImage(
    { bytes, mediaType, ...(payload.question !== undefined ? { question: payload.question } : {}) },
    settings,
    signal,
  )
  return { description: result.description, model: result.model, outputFormat: settings.outputFormat }
}

/**
 * Query the DeepSeek account balance through the shared credential, returning
 * the RPC result shape. Throws (no key, HTTP failure) are converted to
 * `{ ok: false }` errors by the channel handler.
 * @param verifiedConfig - resolved plugin config (deepseekApiKey / deepseekBaseUrl overrides).
 * @param credentials - the lazily-injected credential service, or `undefined`.
 * @param signal - abort signal for the HTTP call.
 * @returns the RPC success value.
 */
export async function checkBalanceRpc(
  verifiedConfig: ResolvedConfig,
  credentials: Context['credentials'] | undefined,
  signal: AbortSignal,
): Promise<BalanceRpcValue> {
  const apiKey = await resolveDeepSeekApiKey(verifiedConfig.deepseekApiKey, credentials)
  if (apiKey === undefined) {
    throw new Error('未配置 DeepSeek API Key；设置环境变量 DEEPSEEK_API_KEY 后重试')
  }
  const balance = await checkDeepSeekBalance(apiKey, { baseUrl: verifiedConfig.deepseekBaseUrl }, signal)
  return { isAvailable: balance.isAvailable, balances: balance.balances }
}

/** Register the `describe_image` / `check_balance` tools and the loopback RPC channel. */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  if (resolved.maxImageBytes < 1 || !Number.isInteger(resolved.maxImageBytes)) {
    throw new Error('describe-image: maxImageBytes must be a positive integer')
  }
  if (resolved.timeoutMs < 1 || !Number.isInteger(resolved.timeoutMs)) {
    throw new Error('describe-image: timeoutMs must be a positive integer')
  }

  // Optional services: present on web surfaces (and headless with base bundle);
  // resolution falls back to env/config when absent. Never fail loud at load.
  // The settings namespace registers exactly once when the services appear;
  // both the RPC handlers and the tool executor share the one scope.
  let settingsScope: SettingsScopeHandle | undefined
  let credentialsProvider: Context['credentials'] | undefined
  ctx.inject(['settings', 'credentials'], (svcCtx) => {
    settingsScope = svcCtx.settings.register(SETTINGS_NS, SettingsSchema)
    credentialsProvider = svcCtx.credentials
  })

  // Serve the whale expression frames as static assets so the browser half can
  // load them by URL. The frames live beside this package's lib/, one level up
  // in assets/frames/compressed/. Registration is guarded by a module-level
  // flag so it happens exactly once regardless of which inject fires first.
  ctx.inject(['connection', 'webServer'], (webCtx) => {
    webCtx.effect(() => {
      const assetsRoot = new URL('../assets/frames/compressed/', import.meta.url)
      return webCtx.webServer.register({
        kind: 'prefix',
        path: '/plugins-assets/dsh-tool-describe-image/frames',
        handler: async (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405)
            res.end()
            return
          }
          const url = new URL(req.url ?? '/', 'http://dsh.internal')
          const name = decodeURIComponent(url.pathname.split('/').pop() ?? '')
          if (name === '' || !/^[\w-]+\.png$/.test(name)) {
            res.writeHead(404)
            res.end()
            return
          }
          const fileUrl = new URL(name, assetsRoot)
          // Confine to the frames directory (no traversal).
          if (!fileUrl.pathname.startsWith(assetsRoot.pathname)) {
            res.writeHead(403)
            res.end()
            return
          }
          try {
            const body = await import('node:fs/promises').then(fs => fs.readFile(fileUrl))
            res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' })
            res.end(body)
          } catch {
            res.writeHead(404)
            res.end()
          }
        },
      })
    }, 'describe-image: frames assets')
  })

  // Browser half calls these endpoints from the whale settings window.
  // Delayed injection: the channel registers when the web host's connection
  // service is live; headless surfaces (no connection) skip it while the
  // model-facing tool above stays available.
  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => connectionCtx.connection.rpc.handle(
      RPC_CHANNEL,
      async (endpoint, payload, signal) => {
        const scope = settingsScope
        try {
          switch (endpoint) {
            case RPC_ENDPOINT_DESCRIBE: {
              const settings = await buildSettings(resolved.apiKey, credentialsProvider, scope, resolved)
              const value = await describeImageRpc(payload as DescribeImageRpcPayload, settings, signal)
              return { ok: true as const, value }
            }
            case RPC_ENDPOINT_GET_CONFIG: {
              const prefs = resolvePrefs(scope, resolved)
              const keyInfo = credentialsProvider === undefined
                ? { configured: (resolved.apiKey ?? process.env.DASHSCOPE_API_KEY ?? '') !== '', source: 'config/env' as const }
                : await credentialsProvider.describe(KEY_CREDENTIAL_REF)
              const value: GetConfigRpcValue = {
                baseUrl: prefs.baseUrl,
                model: prefs.model,
                prompt: prefs.prompt,
                outputFormat: prefs.outputFormat,
                keyConfigured: keyInfo.configured,
                ...(keyInfo.source === undefined ? {} : { keySource: keyInfo.source }),
                ...(prefs.petX === undefined ? {} : { petX: prefs.petX }),
                ...(prefs.petY === undefined ? {} : { petY: prefs.petY }),
              }
              return { ok: true as const, value }
            }
            case RPC_ENDPOINT_SET_CONFIG: {
              const body = payload as SetConfigRpcPayload
              if (body.apiKey !== undefined && body.apiKey !== '') {
                if (credentialsProvider === undefined) {
                  return { ok: false as const, error: { code: 'internal', message: 'describe-image: credential service unavailable', details: {} } }
                }
                await credentialsProvider.set(KEY_CREDENTIAL_REF, body.apiKey)
              }
              if (scope !== undefined && (body.baseUrl !== undefined || body.model !== undefined || body.prompt !== undefined || body.outputFormat !== undefined || body.petX !== undefined || body.petY !== undefined)) {
                await scope.update({
                  ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl } : {}),
                  ...(body.model !== undefined ? { model: body.model } : {}),
                  ...(body.prompt !== undefined ? { prompt: body.prompt } : {}),
                  ...(body.outputFormat !== undefined ? { outputFormat: body.outputFormat } : {}),
                  ...(body.petX !== undefined ? { petX: body.petX } : {}),
                  ...(body.petY !== undefined ? { petY: body.petY } : {}),
                })
              }
              return { ok: true as const, value: { accepted: true } }
            }
            case RPC_ENDPOINT_TEST: {
              const settings = await buildSettings(resolved.apiKey, credentialsProvider, scope, resolved)
              const body = payload as { bytes?: string; mediaType?: string }
              if (body?.bytes === undefined || body?.mediaType === undefined) {
                return { ok: false as const, error: { code: 'bad-request', message: 'describe-image: test requires bytes and mediaType', details: { issues: [] } } }
              }
              const result = await describeImageRpc({ data: body.bytes, mediaType: body.mediaType }, settings, signal)
              const value: TestRpcValue = { ok: true, model: result.model }
              return { ok: true as const, value }
            }
            case RPC_ENDPOINT_BALANCE: {
              const value = await checkBalanceRpc(resolved, credentialsProvider, signal)
              return { ok: true as const, value }
            }
            default:
              return { ok: false as const, error: { code: 'bad-request', message: `describe-image: unknown endpoint "${endpoint}"`, details: { issues: [] } } }
          }
        } catch (error: unknown) {
          return { ok: false as const, error: { code: 'internal', message: error instanceof Error ? error.message : String(error), details: {} } }
        }
      },
      { authority: 'loopback' },
    ), 'describe-image: rpc channel')
  })

  ctx.tools.register(defineTool({
    name: 'describe_image',
    description: 'Describe an image file as text (or structured HTML) using an external vision model (user-configured OpenAI-compatible endpoint). Use this when the active model cannot read images directly: it converts the image at file_path into a description the current model can reason about. Returns the vision model\'s response; the image itself never enters the conversation.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the image file (PNG/JPEG/WebP/GIF).' },
      question: { type: 'string', description: 'Optional specific question about the image, e.g. "What text does the diagram contain?".' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true, description: 'The resolved image path that was described.' },
          description: { type: 'string', required: true, description: 'The vision model\'s response (text description or HTML depending on outputFormat).' },
          model: { type: 'string', required: true, description: 'The vision model id that produced the response.' },
          outputFormat: { type: 'string', required: true, description: 'The output format used: text or html.' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.description }],
    },
    async execute(args, exec) {
      const filePath = args.file_path.trim()
      if (!filePath) {
        throw new Error('file_path must be a non-empty string')
      }
      const target = await ctx.fs.resolve(filePath, { signal: exec.signal })
      const info = await ctx.fs.stat(target, exec.signal)
      if (!info || info.type !== 'file') {
        throw new Error(`cannot describe "${filePath}": not a regular file`)
      }
      const bytes = await ctx.fs.readBytes(target, exec.signal, resolved.maxImageBytes)
      const mediaType = detectMediaType(bytes)
      if (!mediaType) {
        throw new Error(`cannot describe "${filePath}": unsupported image bytes; describe_image accepts PNG/JPEG/WebP/GIF`)
      }
      // Shared lazily-injected scope/credentials (registered once in apply).
      const settings = await buildSettings(resolved.apiKey, credentialsProvider, settingsScope, resolved)
      const result = await describeImage(
        { bytes, mediaType, ...(args.question !== undefined ? { question: args.question } : {}) },
        settings,
        exec.signal,
      )
      return { path: filePath, description: result.description, model: result.model, outputFormat: settings.outputFormat }
    },
  }))

  // DeepSeek balance lookup: the harness runs on DeepSeek, so "how much is
  // left on this account" is answerable with the shared DEEPSEEK_API_KEY.
  ctx.tools.register(defineTool({
    name: 'check_balance',
    description: 'Query the DeepSeek account balance (whether the account is usable and the per-currency remaining credits). Use when the user asks how much balance, credit, or quota remains on the DeepSeek account, or suspects an out-of-funds error. Returns the raw account state from GET /user/balance.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          is_available: { type: 'boolean', required: true, description: 'Whether the DeepSeek account can currently make API calls.' },
          balance_infos: {
            type: 'array',
            required: true,
            description: 'Per-currency remaining balances.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                currency: { type: 'string', required: true, description: 'ISO 4217 currency code, e.g. CNY.' },
                total_balance: { type: 'string', required: true, description: 'Total remaining spendable balance in this currency.' },
                granted_balance: { type: 'string', description: 'Free-granted portion of the balance, when reported.' },
                topped_up_balance: { type: 'string', description: 'Topped-up (paid) portion of the balance, when reported.' },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderBalance(value) }],
    },
    async execute(_args, exec) {
      const apiKey = await resolveDeepSeekApiKey(resolved.deepseekApiKey, credentialsProvider)
      if (apiKey === undefined) {
        throw new Error('未配置 DeepSeek API Key；设置环境变量 DEEPSEEK_API_KEY 后重试')
      }
      const balance = await checkDeepSeekBalance(apiKey, { baseUrl: resolved.deepseekBaseUrl }, exec.signal)
      return {
        is_available: balance.isAvailable,
        balance_infos: balance.balances.map(info => ({
          currency: info.currency,
          total_balance: info.totalBalance,
          ...(info.grantedBalance === undefined ? {} : { granted_balance: info.grantedBalance }),
          ...(info.toppedUpBalance === undefined ? {} : { topped_up_balance: info.toppedUpBalance }),
        })),
      }
    },
  }))
}

/** Render the `check_balance` result as a compact Chinese summary line. */
function renderBalance(value: {
  is_available: boolean
  balance_infos: Array<{ currency: string; total_balance: string; granted_balance?: string; topped_up_balance?: string }>
}): string {
  const buckets = value.balance_infos
    .map(b => {
      const parts = [`${b.currency} ${b.total_balance}`]
      if (b.granted_balance !== undefined) parts.push(`赠送 ${b.granted_balance}`)
      if (b.topped_up_balance !== undefined) parts.push(`充值 ${b.topped_up_balance}`)
      return parts.join(' · ')
    })
    .join('；')
  const status = value.is_available ? '账户可用' : '账户不可用'
  const body = buckets === '' ? '暂无可查余额明细' : `余额：${buckets}`
  return `${status}。${body}`
}
