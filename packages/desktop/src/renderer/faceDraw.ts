/**
 * Builds Ultron's head from the mascot symbol sheet and draws one frame of it.
 * Geometry and constants come from the approved mockup (face-expressions.html).
 */
const NS = 'http://www.w3.org/2000/svg'
const RECESS = 'M18 42 L46 38 L50 42 L54 38 L82 42 L80 56 L66 67 L50 63 L34 67 L20 56 Z'
const RING_COLOURS: readonly (readonly [string, number])[] = [['#ff7a62', 0], ['#ffd27a', 2.1], ['#ffffff', 4.2]]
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
  readonly halo: SVGEllipseElement
  readonly outer: SVGGElement
  readonly open: SVGGElement
  readonly ring: SVGEllipseElement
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
  readonly brows: readonly { readonly side: 'L' | 'R'; readonly cx: number; readonly g: SVGGElement }[]
}

function buildEye(side: 'L' | 'R', cx: number, gaze: SVGGElement, clipId: string): EyeParts {
  const halo = el('ellipse', { cx, cy: 49, rx: 12, ry: 9, filter: 'url(#glow)' }, gaze)
  const outer = el('g', {}, gaze)
  const open = el('g', {}, outer)
  const clip = el('g', { 'clip-path': `url(#${clipId})` }, open)
  el('ellipse', { rx: 9, ry: 6, fill: '#5a1220' }, clip)
  const ring = el('ellipse', { rx: 9, ry: 6, fill: 'none', 'stroke-width': 2.2, filter: 'url(#glow)' }, clip)
  const iris = el('ellipse', { rx: 4.6, ry: 3.4 }, clip)
  el('circle', { cx: -3, cy: -1.6, r: 1.4, fill: '#fff' }, clip)
  const lid = el('polygon', { fill: 'url(#dark)', stroke: '#1d1a26', 'stroke-width': 1 }, clip)
  const arc = el('path', { d: 'M-8.5 3.5 Q0 -9 8.5 3.5', fill: 'none', 'stroke-width': 3.8, 'stroke-linecap': 'round', filter: 'url(#glow)' }, outer)
  return { side, cx, halo, outer, open, ring, iris, lid, arc }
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
  el('ellipse', { rx: 9.8, ry: 6.9 }, el('clipPath', { id: `ec${id}` }, defs))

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
  const eyes = [buildEye('L', 35, gaze, `ec${id}`), buildEye('R', 65, gaze, `ec${id}`)]
  const brows = (['L', 'R'] as const).map((side) => {
    const g = el('g', {}, head)
    el('path', { d: 'M-12 0 L12 0', stroke: '#1d1a26', 'stroke-width': 3.4, 'stroke-linecap': 'round' }, g)
    return { side, cx: side === 'L' ? 34 : 66, g }
  })
  return { head, gaze, rings, ringEls, eyes, brows }
}

/** The current value of every animated part (the springs' positions). */
export type Pose = Readonly<Record<string, number>>

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

function drawEye(e: EyeParts, pose: Pose, rgb: string, light: string): void {
  const left = e.side === 'L'
  const tilt = left ? pose.tiltL! : -pose.tiltR!
  e.outer.setAttribute('transform', `translate(${e.cx} 49) rotate(${tilt.toFixed(2)}) scale(${pose.eyeScale!.toFixed(3)})`)
  e.halo.setAttribute('fill', rgb)
  e.halo.setAttribute('opacity', (0.16 * pose.glow! * (1 - pose.happy!)).toFixed(3))
  e.ring.setAttribute('stroke', rgb)
  e.iris.setAttribute('fill', light)
  e.arc.setAttribute('stroke', rgb)
  e.arc.setAttribute('opacity', pose.happy!.toFixed(3))
  e.open.setAttribute('opacity', (1 - pose.happy!).toFixed(3))
  const open = clamp(left ? pose.openL! : pose.openR!, 0, 1.15)
  const edge = -7.4 + (1 - open) * 14.8
  const slope = Math.tan(((left ? pose.slantL! : pose.slantR!) * 0.6 * Math.PI) / 180) * 10
  const [yl, yr] = left ? [edge - slope, edge + slope] : [edge + slope, edge - slope]
  e.lid.setAttribute('points', `-12,-13 12,-13 12,${yr.toFixed(2)} -12,${yl.toFixed(2)}`)
}

/**
 * Draws one frame. `time` is in seconds and only drives the breathing, tremble and ring spin;
 * `still` (reduced motion) turns all three off so the head only changes when something happens.
 */
export function drawHead(parts: HeadParts, pose: Pose, time: number, still = false): void {
  const rgb = `rgb(${pose.cr! | 0},${pose.cg! | 0},${pose.cb! | 0})`
  const light = `rgb(${pose.cr! | 0},${Math.min(255, pose.cg! + 70) | 0},${Math.min(255, pose.cb! + 70) | 0})`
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
  for (const eye of parts.eyes) drawEye(eye, pose, rgb, light)
  for (const brow of parts.brows) {
    const left = brow.side === 'L'
    const slant = left ? pose.slantL! : -pose.slantR!
    brow.g.setAttribute('transform', `translate(${brow.cx} ${(43 + (left ? pose.browYL! : pose.browYR!)).toFixed(2)}) rotate(${slant.toFixed(2)})`)
  }
  parts.rings.setAttribute('opacity', (pose.rings! * 0.9).toFixed(3))
  if (pose.rings! > 0.02) {
    parts.ringEls.forEach(({ node, phase }, i) => {
      node.setAttribute('ry', (6 + 17 * Math.abs(Math.sin(spinTime * (0.9 + i * 0.35) + phase))).toFixed(2))
      node.setAttribute('transform', `rotate(${((spinTime * (46 + i * 17) + phase * 57) % 360).toFixed(1)} 50 38)`)
    })
  }
}
