import { describe, expect, test } from 'vitest'
import { createBehavior, type BehaviorEvent } from '../src/notch/behavior'

/** Small deterministic generator, so a seed always gives the same face. */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

type Timed = BehaviorEvent & { at: number }

function run(behavior: ReturnType<typeof createBehavior>, from: number, seconds: number, step = 1 / 120): Timed[] {
  const out: Timed[] = []
  for (let t = from; t <= from + seconds + 1e-9; t += step) {
    for (const event of behavior.tick(t)) out.push({ ...event, at: t })
  }
  return out
}

const of = <T extends BehaviorEvent['type']>(events: Timed[], type: T) =>
  events.filter((e) => e.type === type) as Extract<Timed, { type: T }>[]

describe('eyes lead, the head follows', () => {
  test('every gaze is followed by its head move 130 ms later, with the approved formula', () => {
    const b = createBehavior({ random: seeded(7), reducedMotion: false })
    b.drive('idle', 0) // a fixed expression: idle has no extra head tilt
    const events = run(b, 0, 20)
    const gazes = of(events, 'gaze')
    const heads = of(events, 'head')
    expect(gazes.length).toBeGreaterThan(5)
    expect(heads.length).toBe(gazes.length)
    gazes.forEach((g, i) => {
      const h = heads[i]!
      expect(h.at - g.at).toBeGreaterThanOrEqual(0.13 - 1e-9)
      expect(h.at - g.at).toBeLessThan(0.13 + 1 / 120 + 1e-9)
      expect(h.x).toBeCloseTo(g.x * 0.42, 6)
      expect(h.roll).toBeCloseTo(g.x * 0.95, 6)
    })
  })

  test('a large jump of the eyes is flagged so the head can squash', () => {
    const b = createBehavior({ random: seeded(3), reducedMotion: false })
    b.pointer({ dx: 1, dy: 1 }, 0)
    const first = of(run(b, 0, 0.05), 'gaze')
    expect(first[0]).toMatchObject({ x: 6.2, y: 3.6, big: true })
  })

  test('gaze stays inside the eye area', () => {
    const b = createBehavior({ random: seeded(11), reducedMotion: false })
    for (const g of of(run(b, 0, 120), 'gaze')) {
      expect(Math.abs(g.x)).toBeLessThanOrEqual(6.2 + 1e-9)
      expect(Math.abs(g.y)).toBeLessThanOrEqual(3.6 + 1e-9)
    }
  })
})

describe('blinks', () => {
  test('open again 95 ms after closing', () => {
    const b = createBehavior({ random: seeded(5), reducedMotion: false })
    b.drive('idle', 0)
    const events = run(b, 0, 30)
    const closes = of(events, 'blinkClose')
    const opens = of(events, 'blinkOpen')
    expect(closes.length).toBeGreaterThan(3)
    closes.forEach((c, i) => expect(opens[i]!.at - c.at).toBeCloseTo(0.095, 1))
  })

  test('are slow (270 ms) when annoyed', () => {
    const b = createBehavior({ random: seeded(5), reducedMotion: false })
    b.drive('annoyed', 0)
    const events = run(b, 0, 30)
    const closes = of(events, 'blinkClose')
    const opens = of(events, 'blinkOpen')
    expect(closes.length).toBeGreaterThan(2)
    closes.forEach((c, i) => expect(opens[i]!.at - c.at).toBeCloseTo(0.27, 1))
  })

  test('sometimes come in pairs, 260 ms apart', () => {
    // a random that always rolls low makes every normal blink a double one
    const b = createBehavior({ random: () => 0.001, reducedMotion: false })
    b.drive('idle', 0)
    const closes = of(run(b, 0, 4), 'blinkClose')
    expect(closes.length).toBeGreaterThanOrEqual(2)
    expect(closes[1]!.at - closes[0]!.at).toBeCloseTo(0.26, 1)
  })

  test('never happen when happy', () => {
    const b = createBehavior({ random: seeded(9), reducedMotion: false })
    b.drive('happy', 0)
    expect(of(run(b, 0, 30), 'blinkClose')).toHaveLength(0)
  })

  test('angry skips most blinks', () => {
    const normal = createBehavior({ random: seeded(21), reducedMotion: false })
    normal.drive('idle', 0)
    const angry = createBehavior({ random: seeded(21), reducedMotion: false })
    angry.drive('angry', 0)
    const n = of(run(normal, 0, 600, 1 / 30), 'blinkClose').length
    const a = of(run(angry, 0, 600, 1 / 30), 'blinkClose').length
    expect(a / n).toBeGreaterThan(0.15)
    expect(a / n).toBeLessThan(0.5)
  })
})

describe('glances and the pointer', () => {
  test('wandering glances stop while the pointer moves and resume 2.4 s after it stops', () => {
    const b = createBehavior({ random: seeded(13), reducedMotion: false })
    b.drive('idle', 0)
    run(b, 0, 2)
    b.pointer({ dx: 0.2, dy: 0 }, 2)
    const during = run(b, 2, 2.3)
    expect(of(during, 'gaze').every((g) => g.at === of(during, 'gaze')[0]!.at)).toBe(true)
    const after = run(b, 4.4, 8)
    expect(of(after, 'gaze').length).toBeGreaterThan(0)
  })

  test('a lost pointer never throws and lets glances resume', () => {
    const b = createBehavior({ random: seeded(13), reducedMotion: false })
    b.pointer({ dx: 0.5, dy: 0.5 }, 0)
    b.pointer(null, 0.1)
    expect(of(run(b, 0.1, 10), 'gaze').length).toBeGreaterThan(1)
  })
})

describe('the annoyed eye-roll', () => {
  test('first comes 1.2 s after becoming annoyed and follows the five-point path', () => {
    const b = createBehavior({ random: seeded(17), reducedMotion: false })
    b.drive('annoyed', 0)
    const gazes = of(run(b, 0, 2.4), 'gaze').filter((g) => g.at >= 1.2)
    const path = gazes.slice(0, 5).map((g) => [g.x, g.y])
    // the mockup's roll path, shifted by annoyed's slight downward gaze bias (+0.8)
    const expected = [[5, -2.2], [0, -2.6], [-5.5, -1.2], [-5, 2.3], [0, 3.2]]
    path.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(expected[i]![0]!, 6)
      expect(y).toBeCloseTo(expected[i]![1]!, 6)
    })
    expect(gazes[1]!.at - gazes[0]!.at).toBeCloseTo(0.15, 1)
  })
})

describe('the personality cycle', () => {
  test('follows idle, happy, idle, annoyed with the approved hold times', () => {
    const b = createBehavior({ random: seeded(23), reducedMotion: false })
    const changes = of(run(b, 0, 60, 1 / 30), 'expression')
    const names = changes.map((c) => c.name)
    expect(names.slice(0, 6)).toEqual(['idle', 'happy', 'idle', 'annoyed', 'idle', 'happy'])
    for (let i = 1; i < changes.length; i++) {
      const held = changes[i]!.at - changes[i - 1]!.at
      const prev = changes[i - 1]!.name
      if (prev === 'idle') expect(held).toBeGreaterThanOrEqual(2.5 - 0.05)
      else expect(held).toBeGreaterThanOrEqual(4.2 - 0.05)
      expect(held).toBeLessThanOrEqual(6.5 + 0.05)
    }
  })

  test('a real state pauses the cycle and auto resumes it', () => {
    const b = createBehavior({ random: seeded(29), reducedMotion: false })
    run(b, 0, 1)
    b.drive('thinking', 1)
    const driven = of(run(b, 1, 30, 1 / 30), 'expression')
    expect(driven.map((e) => e.name)).toEqual(['thinking'])
    b.drive('auto', 31)
    expect(of(run(b, 31, 20, 1 / 30), 'expression').length).toBeGreaterThan(1)
  })
})

describe('reduced motion', () => {
  test('only blinks and expression changes: no glances, rolls, pointer following or cycling, just the one resting pose', () => {
    const b = createBehavior({ random: seeded(31), reducedMotion: true })
    b.pointer({ dx: 1, dy: 1 }, 0)
    b.drive('annoyed', 0)
    const events = run(b, 0, 40, 1 / 30)
    const types = new Set(events.map((e) => e.type))
    expect([...types].sort()).toEqual(['blinkClose', 'blinkOpen', 'expression', 'gaze', 'head'])
    expect(of(events, 'expression')).toHaveLength(1)
    // the pointer is ignored and nothing wanders: the single gaze and head move are the expression's resting pose
    expect(of(events, 'gaze')).toHaveLength(1)
    expect(of(events, 'head')).toHaveLength(1)
    expect(of(events, 'gaze')[0]).toMatchObject({ x: 0, y: 0.8 })
  })
})

test('the same seed always gives the same face', () => {
  const a = run(createBehavior({ random: seeded(41), reducedMotion: false }), 0, 30, 1 / 30)
  const b = run(createBehavior({ random: seeded(41), reducedMotion: false }), 0, 30, 1 / 30)
  expect(a).toEqual(b)
})

describe('asleep', () => {
  test('driven to sleepy he never blinks, glances or changes mood', () => {
    const b = createBehavior({ random: seeded(11), reducedMotion: false })
    b.drive('sleepy', 0)
    const events = run(b, 0, 40)
    expect(of(events, 'blinkClose')).toHaveLength(0)
    expect(of(events, 'blinkOpen')).toHaveLength(0)
    expect(of(events, 'expression').map((e) => e.name)).toEqual(['sleepy'])
    // the only gaze he makes is the one that settles his eyes straight ahead when he falls asleep
    for (const gaze of of(events, 'gaze')) expect(Math.abs(gaze.x) + Math.abs(gaze.y)).toBeLessThan(1)
  })

  test('waking up (driven back to auto) brings the blinks back', () => {
    const b = createBehavior({ random: seeded(11), reducedMotion: false })
    b.drive('sleepy', 0)
    run(b, 0, 5)
    b.drive('auto', 5)
    expect(of(run(b, 5, 30), 'blinkClose').length).toBeGreaterThan(0)
  })
})

describe('an expression keeps its resting pose even when he is calm (reduced motion)', () => {
  test('sleepy: the droop and the tilt are sent, and the eyes settle downwards', () => {
    const b = createBehavior({ random: seeded(3), reducedMotion: true })
    b.drive('sleepy', 0)
    const events = run(b, 0, 1)
    const head = of(events, 'head').at(-1)!
    expect(head.roll).toBeCloseTo(-6, 6)
    expect(head.y).toBeCloseTo(3 + 0.8 * 0.35, 6)
    expect(of(events, 'gaze').at(-1)).toMatchObject({ x: 0, y: 0.8 })
  })

  test('but calm still means nothing wanders: no glances, no mood cycle, no pointer following', () => {
    const b = createBehavior({ random: seeded(3), reducedMotion: true })
    b.drive('idle', 0)
    b.pointer({ dx: 1, dy: 1 }, 0.1)
    const events = run(b, 0, 30)
    expect(of(events, 'expression').map((e) => e.name)).toEqual(['idle'])
    for (const gaze of of(events, 'gaze')) expect(gaze).toMatchObject({ x: 0, y: 0 }) // only the settling one
    expect(of(events, 'gaze').length).toBeLessThanOrEqual(1)
  })
})
