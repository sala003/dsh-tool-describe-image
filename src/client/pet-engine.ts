/**
 * Pet engine: crossfade animation between expression frames, a timed idle
 * blink loop, and per-gesture expression switching. Pure logic (no DOM/React):
 * the caller drives it with timestamps and renders the current opacity pair.
 *
 * The trick that makes static frames feel alive: at any moment exactly two
 * frames are on screen with smoothly interpolated opacities (crossfade), so a
 * blink reads as a continuous motion instead of a hard cut.
 * @module dsh-tool-describe-image/client/pet-engine
 */

/** One expression: an ordered list of frames (all same size). */
export type ExpressionFrames = readonly string[]

/** A snapshot of what the renderer should draw this tick. */
export interface PetRenderState {
  /** Frame URL currently fading OUT. */
  fromUrl: string
  /** Frame URL currently fading IN. */
  toUrl: string
  /** Opacity of `toUrl` (0..1); `fromUrl` renders at 1 - opacity. */
  progress: number
  /** Current expression name, for diagnostics. */
  expression: string
}

/** Which gesture the pet is currently performing. */
export type PetGesture = 'idle' | 'drag' | 'tap'

/** Options for the idle blink loop. */
export interface PetEngineOptions {
  /** Seconds between idle animation passes (e.g. a blink every ~2.8s). */
  idleIntervalSec: number
  /** Seconds a single idle pass takes (e.g. one blink = 0.35s). */
  idleDurationSec: number
  /** Seconds a tap expression holds before returning to idle. */
  tapHoldSec: number
  /** Seconds to crossfade into a new expression set. */
  crossfadeSec: number
}

/** Default tuning: a relaxed breathing-blink pet. */
export const DEFAULT_PET_OPTIONS: PetEngineOptions = {
  idleIntervalSec: 2.8,
  idleDurationSec: 0.35,
  tapHoldSec: 1.6,
  crossfadeSec: 0.3,
}

/** Complete frame catalog: expression name → ordered frame URLs. */
export type FrameCatalog = Readonly<Record<string, ExpressionFrames>>

/** Collect frame URLs from a module map (id → data URL) by expression prefix. */
export function buildCatalog(
  frames: Readonly<Record<string, string>>,
): FrameCatalog {
  const catalog: Record<string, string[]> = {}
  for (const [id, url] of Object.entries(frames)) {
    const name = id.split('_')[0] ?? 'idle'
    ;(catalog[name] ??= []).push(url)
  }
  return catalog
}

/** Ease-in-out cubic: smooth the linear progress so fades accelerate and decelerate. */
function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2
}

/**
 * Pet animation controller. Call {@link update} with a monotonic timestamp
 * every frame; it returns the opacity pair to render. Pure state machine,
 * no DOM access.
 */
export class PetEngine {
  private readonly frames: FrameCatalog
  private readonly opts: PetEngineOptions
  /** Currently displayed expression set. */
  private current: ExpressionFrames = []
  /** Target expression set during a crossfade (same as current when settled). */
  private target: ExpressionFrames = []
  /** Timestamp the current crossfade started. */
  private fadeStart = 0
  /** Whether a crossfade is in progress (current !== target). */
  private fading = false
  /** Timestamp the current gesture was entered. */
  private gestureAt = 0
  private gesture: PetGesture = 'idle'
  /** Whether the idle blink pass is currently running. */
  private idleInFlight = false
  /** Timestamp the idle pass started. */
  private idleStart = 0
  /** Frame index within the idle pass. */
  private idleFrame = 0

  constructor(frames: FrameCatalog, opts: PetEngineOptions = DEFAULT_PET_OPTIONS) {
    this.frames = frames
    this.opts = opts
    this.current = this.frames.idle ?? []
    this.target = this.current
  }

  /** The current expression name (diagnostics). */
  get expression(): string {
    return this.gesture
  }

  /** Switch to a named expression, crossfading from the current one. */
  show(expression: string): void {
    const next = this.frames[expression] ?? this.frames.idle ?? []
    if (next.length === 0) return
    if (next === this.target) return
    this.target = next
    this.fadeStart = performance.now()
    this.fading = true
  }

  /** Trigger a tap reaction: play a random non-idle expression briefly. */
  tap(): void {
    const candidates = Object.keys(this.frames).filter(k => k !== 'idle')
    const pick = candidates[Math.floor(Math.random() * candidates.length)]
    this.gesture = 'tap'
    this.gestureAt = performance.now()
    this.idleInFlight = false
    if (pick !== undefined) this.show(pick)
  }

  /** Begin dragging: show a surprised/sad expression and stop idle loop. */
  dragStart(): void {
    this.gesture = 'drag'
    this.gestureAt = performance.now()
    this.idleInFlight = false
    this.show(this.frames.surprised !== undefined ? 'surprised' : this.frames.sad !== undefined ? 'sad' : 'idle')
  }

  /** End dragging: return to idle. */
  dragEnd(): void {
    this.gesture = 'idle'
    this.gestureAt = performance.now()
    this.idleInFlight = false
    this.show('idle')
  }

  /**
   * Advance the animation by the elapsed wall time.
   * @param now - monotonic timestamp (ms).
   * @returns the frame pair to render this tick.
   */
  update(now: number): PetRenderState {
    // 1. Gesture hold expiry: a tap returns to idle after tapHoldSec.
    if (this.gesture === 'tap' && now - this.gestureAt > this.opts.tapHoldSec * 1000) {
      this.dragEnd()
    }

    // 2. Crossfade progress: settle `current` onto `target` when done.
    if (this.fading) {
      const raw = Math.min((now - this.fadeStart) / (this.opts.crossfadeSec * 1000), 1)
      const progress = easeInOut(raw)
      const from = this.current[0]
      const to = this.target[0]
      if (raw >= 1) {
        this.current = this.target
        this.fading = false
        const settled = this.current[0]
        return settled === undefined
          ? { fromUrl: '', toUrl: '', progress: 0, expression: this.expression }
          : { fromUrl: settled, toUrl: settled, progress: 0, expression: this.expression }
      }
      if (from !== undefined && to !== undefined && from !== to) {
        return { fromUrl: from, toUrl: to, progress, expression: this.expression }
      }
    }

    // 3. Idle blink loop: after idleInterval, run one pass over the idle frames.
    if (this.gesture === 'idle' && !this.idleInFlight) {
      const due = now - (this.gestureAt > 0 ? this.gestureAt : now) > this.opts.idleIntervalSec * 1000
      if (due || this.frames.idle === undefined || this.current.length < 2) {
        // Start a blink pass when due, or stay steady when only one frame exists.
        if (due && this.frames.idle !== undefined && this.current.length >= 2) {
          this.idleInFlight = true
          this.idleStart = now
          this.idleFrame = 0
        }
      }
    }
    if (this.idleInFlight) {
      const durMs = this.opts.idleDurationSec * 1000
      const raw = Math.min((now - this.idleStart) / durMs, 1)
      const t = easeInOut(raw)
      const len = Math.max(this.current.length, 1)
      const from = this.current[this.idleFrame % len]
      const to = this.current[(this.idleFrame + 1) % len]
      this.idleFrame = Math.floor(raw * len) % len
      if (raw >= 1) {
        this.idleInFlight = false
        this.gestureAt = now
      }
      if (from !== undefined && to !== undefined) {
        return { fromUrl: from, toUrl: to, progress: t, expression: this.expression }
      }
    }

    // 4. Steady state: single frame (or first of current set).
    const steady = this.current[0]
    return steady === undefined
      ? { fromUrl: '', toUrl: '', progress: 0, expression: this.expression }
      : { fromUrl: steady, toUrl: steady, progress: 0, expression: this.expression }
  }
}
