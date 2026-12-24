import type { Panel } from './panel'
import { PhotoFrame } from './photoFrame'
import type { Placement } from '../data/photos'
import { arrange } from './arrange'

function jitter(id: string) {
  let seed = 2166136261
  for (const c of id) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619)
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
}
export class PhotoWall {
  readonly frames: PhotoFrame[] = []
  constructor(readonly panel: Panel) {}
  arrange() {
    const positions = arrange(this.panel, this.frames.map((frame) => frame.aspect))
    positions.forEach((pose, i) => {
      const frame = this.frames[i]
      delete frame.data.anchor
      frame.data.placement = pose
      frame.place(pose)
      frame.data.placement = { ...frame.pose }
    })
  }
  private slot(frame: PhotoFrame, index: number, n: number): Placement {
    const cols = n <= 12 ? Math.min(4, n) : Math.ceil(Math.sqrt((n * 4) / 3))
    const rows = Math.ceil(n / cols)
    const scale = Math.min(1, 4 / cols, 3 / rows)
    const gap = 0.12 * scale
    const cw = Math.min(0.7, (2 * this.panel.halfW - 0.11 - (cols - 1) * gap) / cols)
    const ch = Math.min(0.76, (this.panel.top + this.panel.halfH - 0.12 - (rows - 1) * gap) / rows)
    const row = Math.floor(index / cols),
      col = index % cols
    const count = Math.min(n - row * cols, cols)
    const rand = jitter(frame.data.id)
    const rotation = (rand() * Math.PI) / 60
    return {
      x: ((col - (count - 1) / 2) * (cw + gap) + rand() * 0.02 * scale) * this.panel.sign,
      y:
        (this.panel.top - this.panel.halfH) / 2 +
        ((rows - 1) / 2 - row) * (ch + gap) +
        rand() * 0.02 * scale,
      width: Math.min(cw, ch * frame.aspect),
      rotation,
    }
  }
  layout() {
    const n = this.frames.length
    const fixed = this.frames.filter((f) => f.data.placement || f.data.anchor)
    const free = this.frames.filter((f) => !f.data.placement && !f.data.anchor)
    for (const f of fixed) f.place((f.data.placement ?? f.data.anchor)!)
    if (!free.length) return
    // 手动落点优先。为其余照片跳过已占的格子，必要时再增加行列。
    const extent = (p: Placement, ratio: number) => {
      const c = Math.abs(Math.cos(p.rotation)),
        s = Math.abs(Math.sin(p.rotation))
      return { x: p.x, y: p.y, w: (p.width * (c + s / ratio)) / 2, h: (p.width * (s + c / ratio)) / 2 }
    }
    const reserved = fixed.map((f) => extent(f.pose, f.aspect))
    const fits = (p: Placement, f: PhotoFrame) => {
      const b = extent(p, f.aspect)
      return !reserved.some(
        (a) => Math.abs(a.x - b.x) < a.w + b.w + 0.013 && Math.abs(a.y - b.y) < a.h + b.h + 0.013,
      )
    }
    const original = free.map((f) => this.slot(f, this.frames.indexOf(f), n))
    if (original.every((p, i) => fits(p, free[i]))) {
      free.forEach((f, i) => f.place(original[i]))
      return
    }
    for (let size = n; size <= Math.min(4 * n + 10, n + 100); size++) {
      const result: Placement[] = []
      for (let i = 0; i < size && result.length < free.length; i++) {
        const f = free[result.length],
          p = this.slot(f, i, size)
        if (fits(p, f)) result.push(p)
      }
      if (result.length === free.length) {
        free.forEach((f, i) => f.place(result[i]))
        return
      }
    }
    // 手动铺满整板时仍允许用户叠放，保留所有相框。
    free.forEach((f, i) => f.place(original[i]))
  }
  remove(frame: PhotoFrame) {
    this.frames.splice(this.frames.indexOf(frame), 1)
    frame.dispose()
  }
}
