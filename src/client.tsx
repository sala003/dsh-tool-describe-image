/**
 * Browser half of the describe-image plugin: pasting an image into the composer
 * is intercepted on the document (capture phase, before the native composer
 * handles it), the bytes are sent to the host RPC channel, and the returned
 * text description is written into the composer draft — so a text-only model
 * like DeepSeek can "see" the pasted image without any file path.
 *
 * The paste listener lives in a session-scope dock entry so it can reach the
 * framework-standard `inputActions` (the single public draft-write path) and
 * the session-scoped notice channel (failure toasts). The entry renders a
 * "describing…" status row while a paste is in flight; the host half owns the
 * model-facing tool and the `/dsh-describe-image` RPC channel.
 * @module dsh-tool-describe-image/client
 */

import { useEffect, useState } from 'react'
// Type-only imports activate the SlotMap and standard-kit declaration merges
// (ui-conversation declares 'conversation.input.dock' and the session
// standard props) and the connection client face.
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {
  PropsLocale,
  PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
// Empty type import activates the ui-conversation SlotMap declaration merge
// ('conversation.input.dock' and the session standard kit with inputActions).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Activates the locale Context merge (ctx.locale) for dictionary registration.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { en, zh, type PasteKey } from './client/locales.ts'
import { RPC_CHANNEL, RPC_ENDPOINT_DESCRIBE } from './rpc-contract.ts'

/** Namespace owning the paste status copy. */
const NS = 'describe-image.paste'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Paste-to-description status copy: the in-flight notice and the error toast. */
    'describe-image.paste': PasteKey
  }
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
 * the cordis plugin (top-level `apply`, matching the client-module contract):
 * the client loader resolves the package's module table entry and applies its
 * exports directly.
 */
export const name = 'describe-image-paste-dock'

/** Services required by the plugin. */
export const inject = ['slots', 'connection', 'sessions', 'conversation', 'locale']

/**
 * Register the paste-dock entry into the conversation input dock. A
 * session-scope component binds a document-level capture-phase paste listener
 * that turns a pasted image into a text description in the composer draft,
 * showing a "describing…" row while in flight and a toast on failure.
 * @param ctx - registrant context (disposal rides ctx.effect inside slots.register).
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'describe-image: paste dictionaries')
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

/** Full props: framework standard kit (inputActions) + injected connection + locale seat. */
export type PasteDockProps =
  PropsRuntime<'conversation.input.dock'>
  & PasteDockInjected
  & PropsLocale<typeof NS>

/**
 * Paste-dock component: binds the document paste listener while mounted and
 * routes a pasted image through the host RPC into the composer draft. Shows a
 * "describing…" row while a paste is in flight and a toast on failure.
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
