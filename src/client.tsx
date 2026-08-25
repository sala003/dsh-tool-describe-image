/**
 * Browser half of the describe-image plugin ("大肥鱼看世界"):
 *
 * 1. Paste-to-description: pasting an image into the composer is intercepted
 *    on the document (capture phase), sent to the host RPC, and the returned
 *    text/HTML is written into the composer draft.
 * 2. Floating whale buddy: a fixed-position animated mascot in the
 *    frame-wide `shell.overlay` seat. Clicking it opens the settings window
 *    where the user configures the vision endpoint (baseUrl / apiKey / model
 *    / outputFormat / prompt) and can test the connection.
 *
 * The host half owns the model-facing tool, credentials, settings persistence,
 * and the `/dsh-describe-image` RPC channel.
 * @module dsh-tool-describe-image/client
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
// Type-only imports activate the SlotMap and standard-kit declaration merges.
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {
  PropsLocale,
  PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
// Empty type import activates the ui-conversation SlotMap declaration merge.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Activates the locale Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Activates the ui-layout SlotMap merge ('shell.overlay').
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { en, zh, type PasteKey } from './client/locales.ts'
import { PetEngine } from './client/pet-engine.ts'
import {
  RPC_CHANNEL,
  RPC_ENDPOINT_BALANCE,
  RPC_ENDPOINT_DESCRIBE,
  RPC_ENDPOINT_GET_CONFIG,
  RPC_ENDPOINT_SET_CONFIG,
  RPC_ENDPOINT_TEST,
  type BalanceRpcValue,
  type GetConfigRpcValue,
  type SetConfigRpcPayload,
} from './rpc-contract.ts'

/** Namespace owning the paste status copy. */
const NS = 'describe-image.paste'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Paste status + whale settings copy. */
    'describe-image.paste': PasteKey
  }
}

/** Injected share of the whale entry: connection handle + session list. */
interface WhaleInjected {
  /** Generic RPC caller over the current transport. */
  connection: ConnectionHandle
  /** Session list observable (for agent running-state reactions). */
  sessions: import('@deepseek-ai/dsh-client-runtime/client').ISessions
}

/** Injected share of the paste-dock entry. */
interface PasteDockInjected {
  /** Generic RPC caller over the current transport. */
  connection: ConnectionHandle
  /** Surface a session-scoped notice (the composer's toast channel). */
  notify: (level: 'info' | 'error', text: string) => void
}

/**
 * Plugin name used by loader diagnostics. The browser-half module exports ARE
 * the cordis plugin (top-level `apply`, matching the client-module contract).
 */
export const name = 'describe-image-paste-dock'

/** Services required by the plugin. */
export const inject = ['slots', 'connection', 'sessions', 'conversation', 'locale']

/**
 * Client plugin body: register the whale buddy into the frame-wide overlay
 * seat, bind the paste-to-description listener (session dock entry), and
 * register locale dictionaries.
 * @param ctx - registrant context (disposal rides ctx.effect inside slots.register).
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'describe-image: dictionaries')

  // Frame-wide whale buddy (root overlay seat).
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'describe-image-whale',
    order: 10,
    locale: NS,
    inject: (): WhaleInjected => {
      const connection = ctx.get('connection') as ConnectionHandle | undefined
      if (connection === undefined) {
        throw new Error('describe-image: whale requires the connection service')
      }
      const sessions = ctx.get('sessions') as WhaleInjected['sessions'] | undefined
      if (sessions === undefined) {
        throw new Error('describe-image: whale requires the sessions service')
      }
      return { connection, sessions }
    },
  }, WhaleBuddy))

  // Paste-to-description (session dock entry: reaches inputActions + notify).
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'describe-image-paste',
    order: 10,
    locale: NS,
    inject: (sessionId): PasteDockInjected => {
      const connection = ctx.get('connection') as ConnectionHandle | undefined
      if (connection === undefined) {
        throw new Error('describe-image: paste dock requires the connection service')
      }
      const actx = ctx.sessions.scope(sessionId)
      if (actx === undefined) {
        throw new Error(`describe-image: session "${String(sessionId)}" resolved no scope`)
      }
      const conversation = actx.get('conversation')
      if (conversation === undefined) {
        throw new Error('describe-image: conversation service unavailable')
      }
      return {
        connection,
        notify: (level, text) => { conversation.input.for(actx).notify(level, text) },
      }
    },
  }, PasteDock))
}

/** One pasted image file picked from a clipboard payload. */
interface PastedImage {
  file: File
  mediaType: string
}

/** Read the first image file out of a clipboard data transfer, if any. */
function pastedImage(data: DataTransfer): PastedImage | undefined {
  for (const item of data.items) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (file === null) continue
    const mediaType = file.type
    if (mediaType !== 'image/png' && mediaType !== 'image/jpeg' && mediaType !== 'image/webp' && mediaType !== 'image/gif') continue
    return { file, mediaType }
  }
  return undefined
}

/** Read a File's bytes as a base64 string without a data: URL prefix. */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('describe-image: failed to read pasted image'))
    reader.onload = () => {
      const result = reader.result
      if (typeof result !== 'string') {
        reject(new Error('describe-image: pasted image read produced no data'))
        return
      }
      const comma = result.indexOf(',')
      resolve(comma === -1 ? result : result.slice(comma + 1))
    }
    reader.readAsDataURL(file)
  })
}

/** Full props of the whale overlay entry. */
type WhaleProps =
  PropsRuntime<'shell.overlay'>
  & WhaleInjected
  & PropsLocale<typeof NS>

/** Base URL for whale expression frames served by the host half. */
const FRAMES_BASE = '/plugins-assets/dsh-tool-describe-image/frames'

/** Frame file names by expression (from assets/frames/compressed/). */
const FRAME_FILES: Readonly<Record<string, string[]>> = {
  idle: ['whale-default.png', 'whale-halfcloseeye.png', 'whale-closeeye.png', 'whale-halfcloseeye.png'],
  normal: ['whale-normal.png'],
  happy: ['whale-happy.png'],
  smile: ['whale-smile.png'],
  cute: ['whale-cute.png'],
  sad: ['whale-sad.png'],
}

/** Build the frame URL for one expression+index. */
function frameUrl(expression: string, index: number): string {
  const files = FRAME_FILES[expression]
  const file = files?.[index] ?? FRAME_FILES.idle![0]!
  return `${FRAMES_BASE}/${file}`
}

/** Draft-form state of the settings window. */
interface SettingsDraft {
  baseUrl: string
  apiKey: string
  model: string
  outputFormat: 'text' | 'html'
  prompt: string
}

/** Load the current config from the host into a draft (never the key value). */
async function loadConfig(connection: ConnectionHandle): Promise<SettingsDraft> {
  const result = await connection.rpc.call(RPC_CHANNEL, RPC_ENDPOINT_GET_CONFIG, {})
  if (!result.ok) throw new Error(result.error.message)
  const cfg = result.value as GetConfigRpcValue
  return {
    baseUrl: cfg.baseUrl,
    apiKey: '',
    model: cfg.model,
    outputFormat: cfg.outputFormat === 'html' ? 'html' : 'text',
    prompt: cfg.prompt,
  }
}

/** Smallest valid probe image (1×1 transparent PNG) for connection tests. */
/** Smallest valid probe image (64×64 solid PNG) for connection tests — vision models reject sub-10px images. */
const PROBE_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACLSURBVHhe7dChAQAgEIDAH8rhnPyrdlaAcIXInLvPbBhsGsBg0wAGmwYw2DSAwaYBDDYNYLBpAINNAxhsGsBg0wAGmwYw2DSAwaYBDDYNYLBpAINNAxhsGsBg0wAGmwYw2DSAwaYBDDYNYLBpAINNAxhsGsBg0wAGmwYw2DSAwaYBDDYNYLBpAIPNB3hmEneN0F3hAAAAAElFTkSuQmCC'

/** Format a raw balance RPC value into a human line, e.g. "账户可用 · CNY 110.00（赠送 10.00 · 充值 100.00）". */
function formatBalance(value: BalanceRpcValue, t: PropsLocale<typeof NS>['t']): string {
  const buckets = value.balances
    .map(b => {
      const extras: string[] = []
      if (b.grantedBalance !== undefined && b.grantedBalance !== '') {
        extras.push(`${t('settings.balanceGranted' as const)} ${b.grantedBalance}`)
      }
      if (b.toppedUpBalance !== undefined && b.toppedUpBalance !== '') {
        extras.push(`${t('settings.balanceTopped' as const)} ${b.toppedUpBalance}`)
      }
      const body = `${b.currency} ${b.totalBalance}`
      return extras.length === 0 ? body : `${body}（${extras.join(' · ')}）`
    })
    .join('；')
  const status = value.isAvailable ? t('settings.accountAvailable' as const) : t('settings.accountUnavailable' as const)
  const body = buckets === '' ? t('settings.balanceEmpty' as const) : buckets
  return `${status} · ${body}`
}

/**
 * Whale buddy: a draggable, animated desktop-pet mascot in the frame overlay.
 * Renders expression frames through the PetEngine crossfade when the frame
 * set is available; otherwise falls back to the single artwork + BlinkWhale
 * eyelid system. Pointer-draggable; the resting position persists via
 * settings.
 * @param props - injected connection + locale seat.
 */
export function WhaleBuddy(props: WhaleProps) {
  const { connection, sessions, t } = props
  const [open, setOpen] = useState(false)
  const [bubble, setBubble] = useState<string | null>(null)
  const bubbleTimerRef = useRef(0)
  // Whale position, always tracked in window-relative left/top pixels.
  // Default to the bottom-right corner (window size minus the whale box).
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window === 'undefined' ? 0 : Math.max(window.innerWidth - 96 - 16, 0),
    y: typeof window === 'undefined' ? 0 : Math.max(window.innerHeight - 128 - 16, 0),
  }))
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ dx: number; dy: number } | null>(null)
  const posLoaded = useRef(false)
  const engineRef = useRef<PetEngine | null>(null)
  // DOM refs for direct manipulation (no per-frame React renders).
  const baseImgRef = useRef<HTMLImageElement | null>(null)
  const overlayImgRef = useRef<HTMLImageElement | null>(null)
  if (engineRef.current === null) {
    engineRef.current = new PetEngine({
      idle: FRAME_FILES.idle!.map((_, i) => frameUrl('idle', i)),
      normal: FRAME_FILES.normal!.map((_, i) => frameUrl('normal', i)),
      happy: FRAME_FILES.happy!.map((_, i) => frameUrl('happy', i)),
      smile: FRAME_FILES.smile!.map((_, i) => frameUrl('smile', i)),
      cute: FRAME_FILES.cute!.map((_, i) => frameUrl('cute', i)),
      sad: FRAME_FILES.sad!.map((_, i) => frameUrl('sad', i)),
    })
  }

  // Show a speech bubble above the whale for ~2.4s, then fade it out.
  const say = useCallback((text: string): void => {
    setBubble(text)
    window.clearTimeout(bubbleTimerRef.current)
    bubbleTimerRef.current = window.setTimeout(() => setBubble(null), 2400)
  }, [])

  // rAF loop drives the PetEngine, but renders with a fade-in overlay instead
  // of a two-frame crossfade: the base image stays fully opaque at all times,
  // and the next frame fades in on top. When the fade completes the base is
  // swapped to the new frame while it is 100% opaque, so there is never a
  // translucent double-exposure — expression changes "appear" instead of
  // "fading through". Idle blink frames swap instantly (no fade) so blinks
  // stay crisp.
  useEffect(() => {
    let raf = 0
    let pinned = frameUrl('idle', 0)
    let currentExpr = 'idle'
    let fadeTimer = 0
    const tick = (now: number): void => {
      const engine = engineRef.current
      if (engine !== null) {
        const state = engine.update(now)
        const base = baseImgRef.current
        const overlay = overlayImgRef.current
        if (base !== null && overlay !== null) {
          const next = state.progress === 0 ? state.fromUrl : state.toUrl
          const exprChanged = state.expression !== currentExpr
          if (next !== pinned) {
            if (exprChanged) {
              // Expression switch: fade the new frame in over the pinned one.
              // Keep the base fully opaque underneath; the overlay rises from 0.
              overlay.src = next
              overlay.style.opacity = '1'
              overlay.style.transition = 'opacity 180ms ease-out'
              void overlay.getBoundingClientRect() // flush so the transition runs
              window.clearTimeout(fadeTimer)
              fadeTimer = window.setTimeout(() => {
                // The overlay is now fully opaque; swap the base beneath it and
                // hide the overlay — the swap is invisible.
                base.src = next
                overlay.style.opacity = '0'
                overlay.style.transition = 'none'
                pinned = next
                currentExpr = state.expression
              }, 190)
            } else {
              // Idle blink frame: swap instantly, no fade.
              base.src = next
              overlay.style.opacity = '0'
              pinned = next
            }
          } else if (exprChanged) {
            // Expression changed but the frame URL is identical; just track it.
            currentExpr = state.expression
          }
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(fadeTimer)
    }
  }, [])

  // React to Agent state: when any session reports running (the model is
  // working), switch to a focused/busy expression; when everything settles,
  // return to idle. The session list is the public observable channel.
  const lastRunningRef = useRef<boolean | null>(null)
  useEffect(() => {
    const list = sessions.list
    const evaluate = (): void => {
      const snapshot = list.getSnapshot()
      const running = Object.values(snapshot?.byId ?? {}).some(row => row.running === true)
      if (running === lastRunningRef.current) return
      lastRunningRef.current = running
      if (running) {
        engineRef.current?.show('normal')
        say(t('whale.busy' as const))
      } else {
        engineRef.current?.show('idle')
        say(t('whale.idle' as const))
      }
    }
    evaluate()
    const dispose = list.subscribe(evaluate)
    return dispose
  }, [sessions, say, t])

  // Load the persisted resting position once at mount.
  useEffect(() => {
    if (posLoaded.current) return
    posLoaded.current = true
    void connection.rpc.call(RPC_CHANNEL, RPC_ENDPOINT_GET_CONFIG, {}).then(r => {
      if (r.ok) {
        const cfg = r.value as GetConfigRpcValue
        if (typeof cfg.petX === 'number' && typeof cfg.petY === 'number') {
          setPos({ x: cfg.petX, y: cfg.petY })
        }
      }
    })
  }, [connection])

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLButtonElement>) => {
    // Left button only.
    if (event.button !== 0) return
    event.preventDefault()
    // Compute the offset between the pointer and the whale's current top-left.
    dragRef.current = { dx: event.clientX - pos.x, dy: event.clientY - pos.y }
    setDragging(true)
    engineRef.current?.dragStart()
    say(t('whale.drag' as const))
  }, [pos.x, pos.y, say, t])

  useEffect(() => {
    if (!dragging) return
    const onMove = (event: PointerEvent): void => {
      const drag = dragRef.current
      if (drag === null) return
      setPos({ x: event.clientX - drag.dx, y: event.clientY - drag.dy })
    }
    const onUp = (): void => {
      dragRef.current = null
      setDragging(false)
      engineRef.current?.dragEnd()
      // Persist the resting position.
      setPos(prev => {
        void connection.rpc.call(RPC_CHANNEL, RPC_ENDPOINT_SET_CONFIG, { petX: prev.x, petY: prev.y })
        return prev
      })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragging, connection])

  const style: React.CSSProperties = {
    position: 'fixed',
    left: pos.x,
    top: pos.y,
    width: 96,
    height: 128,
    border: 'none',
    background: 'transparent',
    cursor: dragging ? 'grabbing' : 'grab',
    padding: 0,
    zIndex: 2147483000,
    animation: 'dsh-whale-breathe 3s ease-in-out infinite',
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    touchAction: 'none',
    userSelect: 'none',
  }

  return (
    <>
      <button
        type="button"
        title={t('whale.tooltip' as const)}
        style={style}
        onPointerDown={onPointerDown}
        onClick={() => {
          if (dragging) return
          // Single click: play a reaction expression, never open settings.
          engineRef.current?.tap()
          say(t('whale.tap' as const))
        }}
        onDoubleClick={() => {
          if (dragging) return
          // Double click: open the settings window.
          setOpen(true)
        }}
        aria-label={t('whale.tooltip' as const)}
      >
        <div style={{ position: 'relative', width: '100%', height: '100%' }}>
          <img
            ref={baseImgRef}
            src={frameUrl('idle', 0)}
            alt={t('whale.tooltip' as const)}
            draggable={false}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              pointerEvents: 'none',
            }}
          />
          <img
            ref={overlayImgRef}
            src=""
            alt=""
            aria-hidden="true"
            draggable={false}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              pointerEvents: 'none',
              opacity: 0,
              transition: 'none',
            }}
          />
        </div>
      </button>
      {/* Speech bubble above the whale. */}
      {bubble !== null && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: pos.x + 48 - 90,
            top: pos.y - 34,
            width: 180,
            padding: '6px 10px',
            background: 'var(--dsw-alias-bg-1, #fff)',
            color: 'var(--dsw-alias-text-1, #1a1a1a)',
            borderRadius: 10,
            boxShadow: '0 2px 10px rgba(0,0,0,0.15)',
            fontSize: 12,
            textAlign: 'center',
            zIndex: 2147483001,
            pointerEvents: 'none',
            animation: 'dsh-whale-bubble 0.25s ease-out',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {bubble}
        </div>
      )}
      {open && (
        <WhaleSettingsModal
          connection={connection}
          t={t}
          onClose={() => setOpen(false)}
          x={pos.x}
          y={pos.y}
        />
      )}
      <style>{`
        @keyframes dsh-whale-breathe {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-5px); }
        }
        @keyframes dsh-whale-bubble {
          0% { opacity: 0; transform: translateY(4px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        @keyframes dsh-whale-panel {
          0% { opacity: 0; transform: translateY(8px); }
          100% { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </>
  )
}

/** Full props of the settings modal. */
interface WhaleSettingsModalProps {
  connection: ConnectionHandle
  t: PropsLocale<typeof NS>['t']
  onClose: () => void
  /** Whale top-left position, so the panel floats right above the pet. */
  x: number
  y: number
}

/**
 * Settings panel: baseUrl / apiKey / model / outputFormat / prompt inputs,
 * a connection test, and save. Rendered as a small fixed panel above the
 * whale (positioned from its coordinates), so it follows the pet when the
 * whale moves.
 */
function WhaleSettingsModal({ connection, t, onClose, x, y }: WhaleSettingsModalProps) {
  const [draft, setDraft] = useState<SettingsDraft>({
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    model: 'qwen-vl-plus',
    outputFormat: 'text',
    prompt: '请详细描述这张图片的内容，包括主体、场景、文字和布局。',
  })
  const [keyConfigured, setKeyConfigured] = useState(false)
  const [keySource, setKeySource] = useState<string | undefined>(undefined)
  const [testing, setTesting] = useState(false)
  const [testMsg, setTestMsg] = useState<string | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | undefined>(undefined)
  const [balanceLoading, setBalanceLoading] = useState(false)
  const [balanceState, setBalanceState] = useState<{ kind: 'ok' | 'err'; text: string } | undefined>(undefined)
  const loadedRef = useRef(false)

  useEffect(() => {
    if (loadedRef.current) return
    loadedRef.current = true
    void (async () => {
      try {
        const next = await loadConfig(connection)
        setDraft(next)
        const r = await connection.rpc.call(RPC_CHANNEL, RPC_ENDPOINT_GET_CONFIG, {})
        if (r.ok) {
          const cfg = r.value as GetConfigRpcValue
          setKeyConfigured(cfg.keyConfigured)
          setKeySource(cfg.keySource)
        }
      } catch (err) {
        setTestMsg(String(err))
      }
    })()
  }, [connection])

  const set = useCallback(<K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => {
    setDraft(prev => ({ ...prev, [key]: value }))
  }, [])

  const onTest = useCallback(async () => {
    setTesting(true)
    setTestMsg(undefined)
    try {
      const result = await connection.rpc.call(RPC_CHANNEL, RPC_ENDPOINT_TEST, {
        bytes: PROBE_BASE64,
        mediaType: 'image/png',
      })
      if (result.ok) {
        const value = result.value as { ok?: boolean; model?: string }
        setTestMsg(t('settings.testOk' as const) + (value.model !== undefined ? ` (${value.model})` : ''))
      } else {
        setTestMsg(t('settings.testFail' as const) + `: ${result.error.message}`)
      }
    } catch (err) {
      setTestMsg(t('settings.testFail' as const) + `: ${String(err)}`)
    } finally {
      setTesting(false)
    }
  }, [connection, t])

  const onBalance = useCallback(async () => {
    setBalanceLoading(true)
    setBalanceState(undefined)
    try {
      const result = await connection.rpc.call(RPC_CHANNEL, RPC_ENDPOINT_BALANCE, {})
      if (result.ok) {
        setBalanceState({ kind: 'ok', text: formatBalance(result.value as BalanceRpcValue, t) })
      } else {
        setBalanceState({ kind: 'err', text: `${t('settings.balanceFail' as const)}: ${result.error.message}` })
      }
    } catch (err) {
      setBalanceState({ kind: 'err', text: `${t('settings.balanceFail' as const)}: ${String(err)}` })
    } finally {
      setBalanceLoading(false)
    }
  }, [connection, t])

  const onSave = useCallback(async () => {
    setSaving(true)
    setSavedMsg(undefined)
    try {
      const payload: SetConfigRpcPayload = {
        baseUrl: draft.baseUrl.trim(),
        model: draft.model.trim(),
        outputFormat: draft.outputFormat,
        prompt: draft.prompt,
      }
      if (draft.apiKey.trim() !== '') payload.apiKey = draft.apiKey.trim()
      const result = await connection.rpc.call(RPC_CHANNEL, RPC_ENDPOINT_SET_CONFIG, payload)
      if (result.ok) {
        setSavedMsg(t('settings.saved' as const))
        setKeyConfigured(draft.apiKey.trim() !== '' || keyConfigured)
      } else {
        setSavedMsg(t('settings.saveFail' as const) + `: ${result.error.message}`)
      }
    } catch (err) {
      setSavedMsg(t('settings.saveFail' as const) + `: ${String(err)}`)
    } finally {
      setSaving(false)
    }
  }, [connection, draft, t, keyConfigured])

  return createPortal(
    <div
      role="dialog"
      aria-label={t('settings.title' as const)}
      style={{
        position: 'fixed',
        left: Math.max(x + 48 - 215, 8),
        top: Math.max(y - 470, 8),
        width: 430,
        maxWidth: '92vw',
        maxHeight: '80vh',
        overflow: 'auto',
        background: 'var(--dsw-alias-bg-1, #fff)',
        color: 'var(--dsw-alias-text-1, #1a1a1a)',
        borderRadius: 12,
        padding: 18,
        boxShadow: '0 8px 40px rgba(0,0,0,0.25)',
        fontFamily: 'system-ui, sans-serif',
        fontSize: 14,
        zIndex: 2147483002,
        animation: 'dsh-whale-panel 0.2s ease-out',
      }}
    >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>{t('settings.title' as const)}</h2>
          <button type="button" onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 18 }} aria-label={t('settings.close' as const)}>
            ✕
          </button>
        </div>

        <Field label={t('settings.baseUrl' as const)}>
          <input
            value={draft.baseUrl}
            placeholder={t('settings.baseUrlPlaceholder' as const)}
            onChange={e => set('baseUrl', e.target.value)}
            style={inputStyle}
          />
        </Field>

        <Field label={t('settings.apiKey' as const)}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="password"
              value={draft.apiKey}
              placeholder={t('settings.apiKeyPlaceholder' as const)}
              onChange={e => set('apiKey', e.target.value)}
              style={{ ...inputStyle, flex: 1 }}
            />
            <span style={{ fontSize: 12, color: '#888', whiteSpace: 'nowrap' }}>
              {t('settings.apiKeyStatus' as const)}:{' '}
              {keyConfigured ? t('settings.apiKeyConfigured' as const) : t('settings.apiKeyUnconfigured' as const)}
              {keySource !== undefined ? ` · ${t('settings.keySource' as const)}: ${keySource}` : ''}
            </span>
          </div>
        </Field>

        <Field label={t('settings.model' as const)}>
          <input
            value={draft.model}
            placeholder={t('settings.modelPlaceholder' as const)}
            onChange={e => set('model', e.target.value)}
            style={inputStyle}
          />
        </Field>

        <Field label={t('settings.outputFormat' as const)}>
          <div style={{ display: 'flex', gap: 16 }}>
            <label style={radioStyle}>
              <input
                type="radio"
                checked={draft.outputFormat === 'text'}
                onChange={() => set('outputFormat', 'text')}
              />
              {t('settings.formatText' as const)}
            </label>
            <label style={radioStyle}>
              <input
                type="radio"
                checked={draft.outputFormat === 'html'}
                onChange={() => set('outputFormat', 'html')}
              />
              {t('settings.formatHtml' as const)}
            </label>
          </div>
        </Field>

        <Field label={t('settings.prompt' as const)}>
          <textarea
            value={draft.prompt}
            placeholder={t('settings.promptPlaceholder' as const)}
            onChange={e => set('prompt', e.target.value)}
            rows={4}
            style={{ ...inputStyle, resize: 'vertical', fontFamily: 'inherit' }}
          />
        </Field>

        {testMsg !== undefined && (
          <div style={{ marginTop: 8, fontSize: 13, color: testMsg.startsWith(t('settings.testOk' as const)) ? '#1a7f37' : '#c0392b' }}>
            {testMsg}
          </div>
        )}
        {savedMsg !== undefined && (
          <div style={{ marginTop: 8, fontSize: 13, color: savedMsg.startsWith(t('settings.saved' as const)) ? '#1a7f37' : '#c0392b' }}>
            {savedMsg}
          </div>
        )}
        {balanceState !== undefined && (
          <div style={{ marginTop: 8, fontSize: 13, color: balanceState.kind === 'ok' ? '#1a7f37' : '#c0392b' }}>
            {balanceState.kind === 'ok' ? `${t('settings.balance' as const)}: ` : ''}{balanceState.text}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button
            type="button"
            onClick={onTest}
            disabled={testing}
            style={buttonStyle}
          >
            {testing ? t('settings.testing' as const) : t('settings.test' as const)}
          </button>
          <button
            type="button"
            onClick={onBalance}
            disabled={balanceLoading}
            style={buttonStyle}
            title={t('settings.balance' as const)}
          >
            {balanceLoading ? t('settings.balanceChecking' as const) : t('settings.balanceCheck' as const)}
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            style={{ ...buttonStyle, background: 'var(--dsw-alias-accent, #2563eb)', color: '#fff' }}
          >
            {saving ? '…' : t('settings.save' as const)}
          </button>
        </div>
      </div>,
    document.body,
  )
}

/** One labeled form row. */
function Field(props: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 12, color: '#666', marginBottom: 4 }}>{props.label}</div>
      {props.children}
    </div>
  )
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '7px 10px',
  borderRadius: 6,
  border: '1px solid var(--dsw-alias-border-1, #ccc)',
  background: 'var(--dsw-alias-bg-2, #fafafa)',
  color: 'inherit',
  fontSize: 13,
}

const radioStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  cursor: 'pointer',
}

const buttonStyle: React.CSSProperties = {
  padding: '7px 14px',
  borderRadius: 6,
  border: '1px solid var(--dsw-alias-border-1, #ccc)',
  background: 'var(--dsw-alias-bg-2, #fafafa)',
  cursor: 'pointer',
  fontSize: 13,
}

/** Full props of the paste-dock entry: session standard kit + injected face + locale seat. */
type PasteDockProps =
  PropsRuntime<'conversation.input.dock'>
  & PasteDockInjected
  & PropsLocale<typeof NS>

/**
 * Paste-dock component: binds the document paste listener while mounted and
 * routes a pasted image through the host RPC into the composer draft. Shows a
 * "describing…" row while in flight and a toast on failure.
 * @param props - standard kit (inputActions) plus the injected connection, notice channel, and locale seat.
 */
export function PasteDock(props: PasteDockProps) {
  const { inputActions, connection, notify, t } = props
  const [describing, setDescribing] = useState(false)

  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const data = event.clipboardData
      if (data === null) return
      const image = pastedImage(data)
      if (image === undefined) return
      // The browser's own paste would open the image rail the native composer
      // owns; this plugin replaces that with a text description instead.
      event.preventDefault()
      event.stopPropagation()
      setDescribing(true)
      void (async () => {
        try {
          const base64 = await fileToBase64(image.file)
          const result = await connection.rpc.call(RPC_CHANNEL, RPC_ENDPOINT_DESCRIBE, { data: base64, mediaType: image.mediaType })
          if (result.ok) {
            const value = result.value as { description?: unknown }
            if (typeof value?.description === 'string' && value.description !== '') {
              inputActions.setDraft(value.description)
            } else {
              throw new Error('describe-image: empty description')
            }
          } else {
            throw new Error(result.error.message)
          }
        } catch {
          notify('error', t('describeFailed' as const))
        } finally {
          setDescribing(false)
        }
      })()
    }
    document.addEventListener('paste', onPaste, true)
    return () => document.removeEventListener('paste', onPaste, true)
  }, [connection, inputActions, notify, t])
  return describing ? <span>{t('describing' as const)}</span> : null
}
