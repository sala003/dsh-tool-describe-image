/**
 * Shared RPC contract between the host and browser halves. This module has no
 * runtime dependencies beyond the platform, so the browser bundle can inline it
 * without dragging in host-side services (dsh-tools, dsh-fs, …).
 * @module dsh-tool-describe-image/rpc-contract
 */

/** Absolute RPC channel for the browser half's paste-to-description calls. */
export const RPC_CHANNEL = '/dsh-describe-image'

/** RPC endpoint on {@link RPC_CHANNEL}: describe one base64 image. */
export const RPC_ENDPOINT_DESCRIBE = 'describe'

/** RPC endpoint: read current config (never the key value). */
export const RPC_ENDPOINT_GET_CONFIG = 'get-config'

/** RPC endpoint: persist config (key, baseUrl, model, prompt, outputFormat). */
export const RPC_ENDPOINT_SET_CONFIG = 'set-config'

/** RPC endpoint: test the current connection with a small probe image. */
export const RPC_ENDPOINT_TEST = 'test'

/** RPC endpoint: query the DeepSeek account balance (no payload). */
export const RPC_ENDPOINT_BALANCE = 'balance'

/** RPC payload for {@link RPC_ENDPOINT_DESCRIBE}. */
export interface DescribeImageRpcPayload {
  /** Base64-encoded image bytes (no data: URL prefix). */
  data: string
  /** Declared media type: image/png, image/jpeg, image/webp, or image/gif. */
  mediaType: string
  /** Optional user question to focus the description. */
  question?: string
}

/** RPC success value for {@link RPC_ENDPOINT_DESCRIBE}. */
export interface DescribeImageRpcValue {
  /** The vision model's response (text description or HTML). */
  description: string
  /** The vision model id that produced the response. */
  model: string
  /** The output format used. */
  outputFormat: string
}

/** RPC success value for {@link RPC_ENDPOINT_GET_CONFIG}. */
export interface GetConfigRpcValue {
  /** Current base URL (effective). */
  baseUrl: string
  /** Current model id (effective). */
  model: string
  /** Current prompt (effective). */
  prompt: string
  /** Current output format (effective). */
  outputFormat: string
  /** Whether an API key is configured (never the key value). */
  keyConfigured: boolean
  /** Source layer supplying the key, when configured. */
  keySource?: string
  /** Whale buddy resting position (window-relative pixels). */
  petX?: number
  petY?: number
}

/** RPC payload for {@link RPC_ENDPOINT_SET_CONFIG}; only present fields are written. */
export interface SetConfigRpcPayload {
  /** New API key to store (never returned by get-config). */
  apiKey?: string
  /** New base URL. */
  baseUrl?: string
  /** New model id. */
  model?: string
  /** New prompt. */
  prompt?: string
  /** New output format. */
  outputFormat?: 'text' | 'html'
  /** Whale buddy resting position (window-relative pixels). */
  petX?: number
  petY?: number
}

/** RPC success value for {@link RPC_ENDPOINT_TEST}. */
export interface TestRpcValue {
  /** Whether the probe succeeded. */
  ok: boolean
  /** The model id that answered the probe. */
  model: string
}

/** One currency bucket of the DeepSeek `/user/balance` result. */
export interface BalanceInfoRpcValue {
  /** ISO 4217 currency code, e.g. `CNY`. */
  currency: string
  /** Total remaining spendable balance in this currency. */
  totalBalance: string
  /** Free-granted portion of the balance, when reported. */
  grantedBalance?: string
  /** Topped-up portion of the balance, when reported. */
  toppedUpBalance?: string
}

/** RPC success value for {@link RPC_ENDPOINT_BALANCE}. */
export interface BalanceRpcValue {
  /** Whether the DeepSeek account can currently make API calls. */
  isAvailable: boolean
  /** Per-currency balance breakdowns (usually one `CNY` bucket). */
  balances: BalanceInfoRpcValue[]
}
