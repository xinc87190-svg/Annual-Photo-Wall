import type { WebGLRenderer } from 'three'
import type { PhotoFrame } from '../scene/photoFrame'
import { Tunnel } from '../scene/tunnel'
import { el, setCruise, monthIndex, notice } from '../ui/overlay'
import { two } from '../data/photos'

export class Journey {
  view?: Tunnel
  private pressed = new Set<string>()
  private touch = 0
  private direction?: { id: number; button: HTMLElement }
  get steering() {
    return this.direction !== undefined
  }
  private wheel = 0
  private auto = false
  private marked = 0
  constructor() {
    el('cruise').onclick = () => this.cruise(!this.auto)
    for (const key of ['forward', 'rewind']) {
      const btn = el(key)
      btn.onpointerdown = (e) => {
        if (!this.view || this.direction || e.button !== 0) return
        e.preventDefault()
        btn.setPointerCapture(e.pointerId)
        this.direction = { id: e.pointerId, button: btn }
        this.cruise(false)
        this.touch = key === 'forward' ? 1 : -1
      }
      const release = (e: PointerEvent) => {
        if (this.direction?.id === e.pointerId) this.releaseDirection()
      }
      btn.onpointerup = btn.onpointercancel = btn.onlostpointercapture = release
      btn.onclick = (e) => {
        if (e.detail === 0) this.scroll(key === 'forward' ? 240 : -240)
      }
    }
  }
  private releaseDirection() {
    const held = this.direction
    this.direction = undefined
    this.touch = 0
    if (held?.button.hasPointerCapture(held.id)) held.button.releasePointerCapture(held.id)
  }
  private cruise(enabled: boolean) {
    this.auto = enabled
    setCruise(enabled)
  }
  start(list: PhotoFrame[]) {
    this.view = new Tunnel(list)
    this.marked = 0
    this.mode(true)
  }
  close() {
    this.view?.dispose()
    this.view = undefined
    this.mode(false)
  }
  private mode(on: boolean) {
    this.stop()
    document.body.classList.toggle('journey', on)
    for (const id of ['return', 'journey', 'yearline']) el(id).hidden = !on
    const brand = el('brand')
    const label = on ? '时空隧道' : new Date().getFullYear() + '年度回忆'
    brand.querySelector('b')!.textContent = label
    brand.setAttribute('aria-label', on ? '返回展厅' : label + '，回到展厅入口')
    brand.title = on ? '返回展厅' : '回到展厅入口'
    monthIndex(0)
    el('scene').style.cursor = 'grab'
    el('scene').focus()
  }
  jump(month: number) {
    if (!this.view) return
    this.stop()
    this.view.jump(month)
    if (this.view.month !== month) notice(month + ' 月还没有照片')
  }
  stop() {
    this.pressed.clear()
    this.wheel = 0
    this.releaseDirection()
    if (this.auto || this.view) this.cruise(false)
  }
  key(code: string, down: boolean) {
    if (!this.view) return
    if (!down) {
      this.pressed.delete(code)
      return
    }
    if (code === 'Space') {
      this.cruise(!this.auto)
      return
    }
    this.cruise(false)
    const previous = this.pressed.has(code)
    this.pressed.add(code)
    if (!previous) this.wheel = code === 'KeyS' || code === 'ArrowDown' ? -0.48 : 0.48
  }
  scroll(delta: number) {
    this.cruise(false)
    this.wheel = Math.min(4, Math.max(-4, this.wheel + delta * 0.012))
  }
  render(renderer: WebGLRenderer, dt: number) {
    const v = this.view
    if (!v) return
    const forward =
      Number(this.pressed.has('KeyW') || this.pressed.has('ArrowUp')) -
      Number(this.pressed.has('KeyS') || this.pressed.has('ArrowDown'))
    const speed = forward || this.touch || (this.auto ? 0.76 : this.wheel)
    this.wheel *= Math.exp(-7 * dt)
    v.update(dt, speed)
    if (this.marked !== v.month) {
      this.marked = v.month
      monthIndex(v.month)
      el('journeyMonth').textContent = two(v.month) + ' 月'
    }
    el('yearline').firstElementChild!.setAttribute('style', 'transform:scaleX(' + v.progress + ')')
    renderer.render(v.scene, v.camera)
  }
}
