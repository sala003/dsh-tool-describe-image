/**
 * BlinkWhale — an eyelid blink system for the whale buddy, no Live2D needed.
 *
 * Two closed-eye channels, picked at runtime:
 *  1. CSS eyelids (default): two rounded lids in the whale's body tone that
 *     collapse vertically over the eyes. Eye targets are tuned via
 *     EYE_TARGETS below — open the page with `?whaleDebug=1` to see the
 *     targets outlined in red, then adjust the fractions until the lids sit
 *     on the eyes.
 *  2. Closed-eye image (high-fidelity): pass `closedSrc` (a same-size
 *     transparent PNG of the whale with its eyes shut, e.g. a base64 data
 *     URL in whale-image.ts). The lid layer then swaps to a full-image
 *     opacity fade, which reads as a blink at buddy size.
 *
 * The scheduler blinks on a human-like random cadence (2.5–6s), pokes an
 * extra quick blink on hover (a "I see you" beat), and stands still under
 * prefers-reduced-motion.
 */
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEventHandler, ReactNode } from 'react'

/** A single eyelid target as fractions of the buddy image box (0..1). */
interface EyeTarget {
  /** Lid center x as a fraction of the image width. */
  x: number
  /** Lid center y as a fraction of the image height. */
  y: number
  /** Lid width as a fraction of the image width. */
  w: number
  /** Lid height as a fraction of the image height. */
  h: number
}

/**
 * Eye targets, tuned for assets/whale.buddy.png (132×190). Blind-guessed
 * defaults: if the lids don't sit on the eyes in your build, load the page
 * with `?whaleDebug=1` and adjust the fractions below (or tell me the
 * numbers and I'll update them). Side-view mascots with a single visible
 * eye should delete the second entry.
 */
const EYE_TARGETS: EyeTarget[] = [
  { x: 0.42, y: 0.40, w: 0.09, h: 0.06 },
  { x: 0.58, y: 0.40, w: 0.09, h: 0.06 },
]

/** Lid fill: the whale's belly tone. Adjust to match the artwork. */
const LID_COLOR = 'rgba(216, 232, 240, 0.98)'

/** Blink timing in milliseconds: close fast, open slower (human cadence). */
const CLOSE_MS = 60
const OPEN_MS = 90
/** Extra beat gap for the hover double-blink. */
const DOUBLE_BLINK_GAP_MS = 240
/** Random blink interval window (min..max), milliseconds. */
const BLINK_MIN_MS = 2500
const BLINK_MAX_MS = 6000
/** Delay before the first blink so the mascot "wakes up" quickly. */
const FIRST_BLINK_DELAY_MS = 1500

/** Blink state machine phases. */
type BlinkPhase = 'idle' | 'closing' | 'opening'

/** Full props of the blink whale layer. */
export interface BlinkWhaleProps {
  /** Open-eyes artwork (data URL or path). */
  src: string
  /** Accessible name of the mascot. */
  alt: string
  /** Optional same-size closed-eyes artwork; enables the image channel. */
  closedSrc?: string
  /** Inline styles applied to the artwork image. */
  style?: CSSProperties
  /** Hover triggers a quick double blink (default true). */
  hoverPoke?: boolean
  /** Handlers attached to the root box (e.g. hover). */
  onMouseEnter?: MouseEventHandler<HTMLDivElement>
  onMouseLeave?: MouseEventHandler<HTMLDivElement>
  /** Extra content layered under the lids (unused today; keeps the box flexible). */
  children?: ReactNode
}

/** Blink scheduler: random cadence + hover poke, aware of reduced motion. */
function useBlink(): { phase: BlinkPhase; poke: () => void } {
  const [phase, setPhase] = useState<BlinkPhase>('idle')
  const timers = useRef<number[]>([])

  // Respect prefers-reduced-motion: stand still entirely.
  const reduced = useRef(
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
  ).current

  function clearTimers(): void {
    for (const id of timers.current) window.clearTimeout(id)
    timers.current = []
  }

  function armSchedule(): void {
    timers.current.push(window.setTimeout(() => {
      blink()
    }, BLINK_MIN_MS + Math.random() * (BLINK_MAX_MS - BLINK_MIN_MS)))
  }

  /** One blink pass: closing → opening → idle, then re-arm the cadence. */
  function blink(): void {
    clearTimers()
    setPhase('closing')
    timers.current.push(window.setTimeout(() => setPhase('opening'), CLOSE_MS))
    timers.current.push(window.setTimeout(() => {
      setPhase('idle')
      armSchedule()
    }, CLOSE_MS + OPEN_MS))
  }

  // Hover beat: a quick double blink ("I see you"), then re-arm the cadence.
  function poke(): void {
    if (reduced) return
    clearTimers()
    setPhase('closing')
    timers.current.push(window.setTimeout(() => setPhase('opening'), CLOSE_MS))
    timers.current.push(window.setTimeout(() => setPhase('closing'), CLOSE_MS + OPEN_MS + DOUBLE_BLINK_GAP_MS))
    timers.current.push(window.setTimeout(() => setPhase('opening'), 2 * CLOSE_MS + OPEN_MS + DOUBLE_BLINK_GAP_MS))
    timers.current.push(window.setTimeout(() => {
      setPhase('idle')
      armSchedule()
    }, 2 * CLOSE_MS + 2 * OPEN_MS + DOUBLE_BLINK_GAP_MS))
  }

  useEffect(() => {
    if (reduced) return
    timers.current.push(window.setTimeout(() => {
      blink()
    }, FIRST_BLINK_DELAY_MS))
    return clearTimers
  }, [reduced])

  return { phase, poke }
}

/** Debug overlay: red dashed boxes at the eye targets (?whaleDebug=1). */
function debugTargets(style: CSSProperties): CSSProperties | undefined {
  const debug = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('whaleDebug')
  return debug ? {
    ...style,
    outline: '1px dashed rgba(255, 32, 32, 0.9)',
    outlineOffset: -1,
    background: 'rgba(255, 32, 32, 0.12)',
  } : undefined
}

/**
 * Blink whale: the buddy artwork plus an eyelid layer that blinks on a
 * human cadence. Callers keep the surrounding button/breathing animation.
 */
export function BlinkWhale(props: BlinkWhaleProps) {
  const { src, alt, closedSrc, style, hoverPoke = true, onMouseEnter, onMouseLeave, children } = props
  const { phase, poke } = useBlink()

  const handleMouseEnter: MouseEventHandler<HTMLDivElement> = (event) => {
    if (hoverPoke) poke()
    onMouseEnter?.(event)
  }

  const closed = phase === 'closing' || phase === 'opening'
  const lidTransform = phase === 'idle' ? 'scaleY(0.06)' : 'scaleY(1)'
  const lidTransition = phase === 'opening'
    ? `transform ${OPEN_MS}ms ease-out, opacity ${OPEN_MS}ms ease-out`
    : `transform ${CLOSE_MS}ms ease-in, opacity ${CLOSE_MS}ms ease-in`

  return (
    <div
      style={{ position: 'relative', width: '100%', height: '100%' }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {children}
      <img
        src={src}
        alt={alt}
        draggable={false}
        style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', ...style }}
      />
      {closedSrc !== undefined ? (
        // High-fidelity channel: closed-eyes artwork, cross-fade both ways.
        <img
          src={closedSrc}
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
            opacity: closed ? 1 : 0,
            transition: `opacity ${closed ? CLOSE_MS : OPEN_MS}ms ease-in`,
          }}
        />
      ) : (
        // Default channel: two CSS eyelids collapsing over the eyes.
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            opacity: closed ? 1 : 0,
            pointerEvents: 'none',
            transition: lidTransition,
          }}
        >
          {EYE_TARGETS.map((eye, i) => {
            const lid: CSSProperties = {
              position: 'absolute',
              left: `${(eye.x - eye.w / 2) * 100}%`,
              top: `${(eye.y - eye.h / 2) * 100}%`,
              width: `${eye.w * 100}%`,
              height: `${eye.h * 100}%`,
              background: LID_COLOR,
              borderRadius: '50%',
              transformOrigin: 'center',
              transform: lidTransform,
            }
            return <div key={i} style={debugTargets(lid) ?? lid} />
          })}
        </div>
      )}
    </div>
  )
}
