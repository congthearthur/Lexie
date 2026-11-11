/**
 * Builds Lexie's head from the mascot symbol sheet and draws one frame of it.
 * Geometry and constants come from the approved mockup (face-expressions.html).
 */
const NS = 'http://www.w3.org/2000/svg'
const RECESS = 'M19 29 Q19 7 41 7 H59 Q81 7 81 29 V42 Q81 64 59 64 H41 Q19 64 19 42 Z'
const EYE_Y = 36
const GLASSES = 'M25.4 28.4 L46.8 30.2 L45 41 L31.3 42 Z M74.6 28.4 L53.2 30.2 L55 41 L68.7 42 Z M46.8 33.8 H53.2 M25.4 28.4 L22.3 26.6 M74.6 28.4 L77.7 26.6'
const RING_COLOURS: readonly (readonly [string, number])[] = [['#9aa3b8', 0], ['#c8963e', 2.1], ['#ffffff', 4.2]]
let uid = 0

type Attrs = Readonly<Record<string, string | number>>

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Attrs, parent: Element): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, name)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
  parent.appendChild(node)
  return node
}

interface EyeParts {
  readonly side: 'L' | 'R'
  readonly cx: number
  readonly outer: SVGGElement
  readonly open: SVGGElement
  readonly iris: SVGEllipseElement
  readonly lid: SVGPolygonElement
  readonly arc: SVGPathElement
}

export interface HeadParts {
  readonly head: SVGGElement
  readonly gaze: SVGGElement
  readonly rings: SVGGElement
  readonly ringEls: readonly { readonly node: SVGEllipseElement; readonly phase: number }[]
  readonly eyes: readonly EyeParts[]
  readonly smile: SVGPathElement
  readonly brows: readonly { readonly side: 'L' | 'R'; readonly cx: number; readonly g: SVGGElement }[]
}

function buildEye(side: 'L' | 'R', cx: number, gaze: SVGGElement, clipId: string): EyeParts {
  const outer = el('g', {}, gaze)
  const open = el('g', {}, outer)
  const clip = el('g', { 'clip-path': `url(#${clipId})` }, open)
  const iris = el('ellipse', { rx: 3.8, ry: 5.5, fill: '#0a0b10' }, clip)
  el('ellipse', { cx: -1.2, cy: -2.2, rx: 1, ry: 1.3, fill: '#fff' }, clip)
  const lid = el('polygon', { fill: '#f1f3f8' }, clip)
  const arc = el('path', { d: 'M-4.6 2.2 Q0 -5.6 4.6 2.2', fill: 'none', stroke: '#0a0b10', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, outer)
  return { side, cx, outer, open, iris, lid, arc }
}

/**
 * Builds the head inside `svg` (viewBox -22 -2 144 82) using `#p-head` from the inlined symbol sheet.
 * `ringScale` shrinks the thinking rings' orbit for small sizes (the notch pill) so they are never cut off.
 */
export function buildHead(svg: SVGSVGElement, ringScale = 1): HeadParts {
  const id = ++uid
  svg.setAttribute('viewBox', '-22 -2 144 82')
  const defs = el('defs', {}, svg)
  el('path', { d: RECESS }, el('clipPath', { id: `rc${id}` }, defs))
  el('ellipse', { rx: 6, ry: 8 }, el('clipPath', { id: `ec${id}` }, defs))

  const rings = el('g', { opacity: 0, 'data-part': 'rings' }, svg)
  const orbit = el('g', { transform: `translate(50 38) scale(${ringScale}) translate(-50 -38)` }, rings)
  const ringEls = RING_COLOURS.map(([stroke, phase]) => ({
    node: el('ellipse', { cx: 50, cy: 38, rx: 62, ry: 14, fill: 'none', stroke, 'stroke-width': 1, 'stroke-linecap': 'round', 'stroke-dasharray': '90 14' }, orbit),
    phase,
  }))

  const head = el('g', { 'data-part': 'head' }, svg)
  el('use', { href: '#p-head' }, head)
  const recess = el('g', { 'clip-path': `url(#rc${id})` }, head)
  const gaze = el('g', { 'data-part': 'gaze' }, recess)
  const eyes = [buildEye('L', 39, gaze, `ec${id}`), buildEye('R', 61, gaze, `ec${id}`)]
  const brows = (['L', 'R'] as const).map((side) => {
    const g = el('g', {}, head)
    el('path', { d: 'M-6 0 L6 0', stroke: '#0a0b10', 'stroke-width': 1.9, 'stroke-linecap': 'round' }, g)
    return { side, cx: side === 'L' ? 37 : 63, g }
  })
  // the glasses sit in front of the eyes and stay put while the eyes look around
  el('path', { d: GLASSES, fill: 'none', stroke: '#0a0b10', 'stroke-width': 1.8, 'stroke-linejoin': 'miter', 'stroke-linecap': 'square' }, head)
  const smile = el('path', { d: 'M45.8 47.5 q4.2 3.2 8.4 0', fill: 'none', stroke: '#0a0b10', 'stroke-width': 1.8, 'stroke-linecap': 'round' }, head)
  return { head, gaze, rings, ringEls, eyes, brows, smile }
}

/** The current value of every animated part (the springs' positions). */
export type Pose = Readonly<Record<string, number>>

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

function drawEye(e: EyeParts, pose: Pose): void {
  const left = e.side === 'L'
  const tilt = left ? pose.tiltL! : -pose.tiltR!
  e.outer.setAttribute('transform', `translate(${e.cx} ${EYE_Y}) rotate(${tilt.toFixed(2)}) scale(${pose.eyeScale!.toFixed(3)})`)
  e.arc.setAttribute('opacity', pose.happy!.toFixed(3))
  e.open.setAttribute('opacity', (1 - pose.happy!).toFixed(3))
  const open = clamp(left ? pose.openL! : pose.openR!, 0, 1.15)
  const edge = -5.6 + (1 - open) * 11.2
  const slope = Math.tan(((left ? pose.slantL! : pose.slantR!) * 0.6 * Math.PI) / 180) * 5
  const [yl, yr] = left ? [edge - slope, edge + slope] : [edge + slope, edge - slope]
  e.lid.setAttribute('points', `-8,-9 8,-9 8,${yr.toFixed(2)} -8,${yl.toFixed(2)}`)
}

/**
 * Draws one frame. `time` is in seconds and only drives the breathing, tremble and ring spin;
 * `still` (reduced motion) turns all three off so the head only changes when something happens.
 */
export function drawHead(parts: HeadParts, pose: Pose, time: number, still = false): void {
  const motion = still ? 0 : 1
  const jitterX = motion * pose.shake! * (Math.sin(time * 61) + Math.sin(time * 97)) * 0.35
  const jitterY = motion * pose.shake! * (Math.sin(time * 73) + Math.sin(time * 113)) * 0.25
  const breathe = motion * Math.sin(time * 1.7) * 0.35
  const spinTime = still ? 0 : time
  const sx = pose.headScale! * pose.sx!
  const sy = pose.headScale! * pose.sy!
  parts.head.setAttribute(
    'transform',
    `translate(${(pose.hx! + jitterX).toFixed(2)} ${(pose.hy! + jitterY + breathe).toFixed(2)}) translate(50 70) rotate(${pose.hr!.toFixed(2)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)}) translate(-50 -70)`,
  )
  parts.gaze.setAttribute('transform', `translate(${pose.gx!.toFixed(2)} ${pose.gy!.toFixed(2)})`)
  for (const eye of parts.eyes) drawEye(eye, pose)
  for (const brow of parts.brows) {
    const left = brow.side === 'L'
    const slant = left ? pose.slantL! : -pose.slantR!
    brow.g.setAttribute('transform', `translate(${brow.cx} ${(24 + (left ? pose.browYL! : pose.browYR!)).toFixed(2)}) rotate(${slant.toFixed(2)})`)
  }
  parts.rings.setAttribute('opacity', (pose.rings! * 0.9).toFixed(3))
  if (pose.rings! > 0.02) {
    parts.ringEls.forEach(({ node, phase }, i) => {
      node.setAttribute('ry', (6 + 17 * Math.abs(Math.sin(spinTime * (0.9 + i * 0.35) + phase))).toFixed(2))
      node.setAttribute('transform', `rotate(${((spinTime * (46 + i * 17) + phase * 57) % 360).toFixed(1)} 50 38)`)
    })
  }
}
