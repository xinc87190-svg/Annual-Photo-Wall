import { Raycaster, Vector2, Vector3, type PerspectiveCamera, type Object3D } from 'three'
import type { PhotoFrame } from '../scene/photoFrame'
import type { Panel } from '../scene/panel'

export class Picker {
  private ray = new Raycaster()
  private bodies = new Map<Object3D, PhotoFrame>()
  private targets: Object3D[] = []
  private spots = new Map<Object3D, string>()
  private spotTargets: Object3D[] = []
  private hovered?: PhotoFrame
  selected?: PhotoFrame
  constructor(
    private camera: PerspectiveCamera,
    private canvas: HTMLCanvasElement,
    private panels: Panel[],
  ) {}
  register(frame: PhotoFrame) {
    if (this.bodies.has(frame.body)) return
    this.bodies.set(frame.body, frame)
    this.targets.push(frame.body)
  }
  registerHotspot(name: string, objects: Object3D[]) {
    for (const object of objects) {
      if (this.spots.has(object)) continue
      this.spots.set(object, name)
      this.spotTargets.push(object)
    }
  }
  hotspot(x: number, y: number) {
    if (!this.spotTargets.length) return undefined
    const hit = this.cast(x, y).intersectObjects(this.spotTargets, false)[0]
    return hit ? this.spots.get(hit.object) : undefined
  }
  remove(frame: PhotoFrame) {
    if (!this.bodies.delete(frame.body)) return
    this.targets.splice(this.targets.indexOf(frame.body), 1)
    if (this.hovered === frame) this.hover()
    if (this.selected === frame) this.select()
  }
  private cast(x: number, y: number) {
    const b = this.canvas.getBoundingClientRect()
    this.camera.updateMatrixWorld()
    this.ray.setFromCamera(
      new Vector2((2 * (x - b.left)) / b.width - 1, 1 - (2 * (y - b.top)) / b.height),
      this.camera,
    )
    return this.ray
  }
  photo(x: number, y: number) {
    // body 的曲线轮廓随相框改变，精确几何拾取可让透明角下方的照片被选中。
    const hit = this.cast(x, y).intersectObjects(this.targets, false)[0]
    return hit ? this.bodies.get(hit.object) : undefined
  }
  board(x: number, y: number) {
    const hit = this.cast(x, y).intersectObjects(
      this.panels.map((p) => p.mesh),
      false,
    )[0]
    const panel = hit && this.panels.find((p) => p.mesh === hit.object)
    if (panel) return { panel, point: panel.local(hit.point) }
  }
  plane(x: number, y: number, panel: Panel) {
    const hit = this.cast(x, y).ray.intersectPlane(panel.plane, new Vector3())
    return hit ? panel.local(hit) : undefined
  }
  hover(frame?: PhotoFrame, spot = false) {
    if (this.hovered && this.hovered !== this.selected) this.hovered.highlight(false)
    this.hovered = frame
    if (frame) frame.highlight(true, frame === this.selected)
    this.canvas.style.cursor = frame || spot ? 'pointer' : 'grab'
  }
  select(frame?: PhotoFrame) {
    this.selected?.highlight(false)
    this.selected = frame
    frame?.highlight(true, true)
  }
}
