import type { Vector3 } from 'three'
import type { Style, Entry, FrameShape } from '../data/photos'
import type { PhotoFrame } from '../scene/photoFrame'
import type { Picker } from './pick'

export class Editor {
  enabled = false
  private drag?: { frame: PhotoFrame; offset: Vector3 }
  constructor(
    private pick: Picker,
    private save: (data: Entry) => void,
    private erase: (frame: PhotoFrame) => void,
    private change: (frame?: PhotoFrame) => void,
  ) {}
  get selected() {
    return this.pick.selected
  }
  select(frame?: PhotoFrame) {
    this.pick.select(frame)
    this.change(frame)
  }
  start(frame: PhotoFrame, x: number, y: number) {
    this.select(frame)
    const offset = this.pick.plane(x, y, frame.panel)
    if (offset) {
      offset.x -= frame.pose.x
      offset.y -= frame.pose.y
      this.drag = { frame, offset }
    }
  }
  move(x: number, y: number) {
    if (!this.drag) return
    const { frame, offset } = this.drag
    const local = this.pick.plane(x, y, frame.panel)?.sub(offset)
    if (local) frame.place({ ...frame.pose, x: local.x, y: local.y }, true)
  }
  end(moved: boolean) {
    if (this.drag && moved) this.commit(this.drag.frame)
    this.drag = undefined
  }
  private commit(frame: PhotoFrame) {
    frame.data.placement = { ...frame.pose }
    delete frame.data.anchor
    frame.place(frame.pose)
    this.save(frame.data)
    this.change(frame)
  }
  shape(shape: FrameShape, ratio?: number) {
    const f = this.selected
    if (!f || !this.enabled) return
    f.reshape(shape, ratio)
    this.commit(f)
  }
  size(width: number, height?: number) {
    const f = this.selected
    if (!f || !this.enabled || !Number.isFinite(width) || width <= 0) return
    if (height !== undefined && height > 0)
      f.reshape('custom', Math.max(0.25, Math.min(4, width / height)))
    f.place({ ...f.pose, width }, true)
    this.commit(f)
  }
  resize(frame: PhotoFrame, delta: number) {
    if (this.selected !== frame) this.select(frame)
    frame.place({ ...frame.pose, width: frame.pose.width * Math.exp(-delta * 0.0018) }, true)
    this.commit(frame)
  }
  act(action: 'rotate' | 'delete' | Style) {
    const f = this.selected
    if (!this.enabled || !f) return
    if (action === 'delete') {
      this.drag = undefined
      this.select()
      f.data.deleted = true
      this.erase(f)
      return
    }
    if (action === 'rotate') f.place({ ...f.pose, rotation: f.pose.rotation - Math.PI / 12 }, true)
    else f.restyle(action)
    this.commit(f)
  }
}
