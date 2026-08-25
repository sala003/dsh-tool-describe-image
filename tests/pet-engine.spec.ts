import { describe, expect, it, vi } from 'vitest'
import { buildCatalog, PetEngine } from '../src/client/pet-engine.ts'

const frames = {
  'idle_0': 'data:idle0',
  'idle_1': 'data:idle1',
  'idle_2': 'data:idle2',
  'smile_0': 'data:smile0',
  'surprised_0': 'data:surprised0',
}

describe('buildCatalog', () => {
  it('groups frames by expression prefix', () => {
    const catalog = buildCatalog(frames)
    expect(catalog.idle).toEqual(['data:idle0', 'data:idle1', 'data:idle2'])
    expect(catalog.smile).toEqual(['data:smile0'])
    expect(catalog.surprised).toEqual(['data:surprised0'])
  })
})

describe('PetEngine', () => {
  it('renders a steady single frame initially', () => {
    const engine = new PetEngine(buildCatalog(frames), { idleIntervalSec: 100, idleDurationSec: 1, tapHoldSec: 1, crossfadeSec: 1 })
    const state = engine.update(0)
    expect(state.fromUrl).toBe('data:idle0')
    expect(state.toUrl).toBe('data:idle0')
    expect(state.progress).toBe(0)
  })

  it('crossfades into a tap expression and back to idle after hold', () => {
    const engine = new PetEngine(buildCatalog(frames), { idleIntervalSec: 100, idleDurationSec: 1, tapHoldSec: 2, crossfadeSec: 1 })
    // engine.tap() picks a random non-idle expression; pin the RNG to the first
    // candidate (smile) so the assertions below are deterministic.
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    const t0 = performance.now()
    engine.tap()
    random.mockRestore()
    // Mid crossfade: from idle0 toward smile0.
    const mid = engine.update(t0 + 500)
    expect(mid.fromUrl).toBe('data:idle0')
    expect(mid.toUrl).toBe('data:smile0')
    expect(mid.progress).toBeGreaterThan(0)
    expect(mid.progress).toBeLessThan(1)
    // After the crossfade completes (and still within the tap hold), steady on smile0.
    const settled = engine.update(t0 + 1500)
    expect(settled.fromUrl).toBe('data:smile0')
    // After the tap hold expires, returns to idle.
    const back = engine.update(t0 + 3000)
    expect(back.toUrl).toBe('data:idle0')
  })

  it('shows a surprised expression while dragging', () => {
    const engine = new PetEngine(buildCatalog(frames), { idleIntervalSec: 100, idleDurationSec: 1, tapHoldSec: 1, crossfadeSec: 1 })
    engine.dragStart()
    const state = engine.update(1500)
    expect(state.toUrl).toBe('data:surprised0')
  })

  it('idle loop walks frames over the idle duration', () => {
    const engine = new PetEngine(buildCatalog(frames), { idleIntervalSec: 0, idleDurationSec: 0.2, tapHoldSec: 1, crossfadeSec: 1 })
    // idleInterval 0 → immediately starts an idle pass.
    const state = engine.update(0)
    expect(state.expression).toBe('idle')
    // After the pass duration, returns to steady.
    const after = engine.update(300)
    expect(after.fromUrl).toBe('data:idle0')
  })
})
