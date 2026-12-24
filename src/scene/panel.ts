import { Group, Mesh, Plane, Vector3, MathUtils } from 'three'
import type { Placement } from '../data/photos'

// x、y 与模型的局部轴同向，面板背向 +Z 时只翻转画框，保留坐标的符号。
export class Panel {
  readonly month: number
  readonly halfW: number
  readonly halfH: number
  readonly halfD: number
  readonly sign: number
  readonly normal: Vector3
  readonly center: Vector3
  readonly plane: Plane
  readonly frames = new Group()
  readonly top: number

  constructor(readonly mesh: Mesh) {
    this.month = Number(mesh.userData.month)
    mesh.geometry.computeBoundingBox()
    const dims = mesh.geometry.boundingBox!.getSize(new Vector3())
    this.halfW = dims.x / 2
    this.halfH = dims.y / 2
    this.halfD = dims.z / 2
    this.top = this.halfH - 0.26 // 留出顶部月份标牌
    const z = new Vector3(0, 0, 1).transformDirection(mesh.matrixWorld)
    this.sign = mesh.getWorldPosition(new Vector3()).dot(z) > 0 ? -1 : 1
    this.normal = z.multiplyScalar(this.sign)
    this.center = mesh.localToWorld(new Vector3(0, 0, this.sign * this.halfD))
    this.plane = new Plane().setFromNormalAndCoplanarPoint(this.normal, this.center)
    this.frames.position.z = this.sign * (this.halfD + 0.02)
    mesh.add(this.frames)
  }
  local(hit: Vector3) {
    return this.mesh.worldToLocal(hit.clone())
  }
  fit(p: Placement, aspect: number, manual = false): Placement {
    const c = Math.abs(Math.cos(p.rotation)),
      s = Math.abs(Math.sin(p.rotation))
    const w = c + s / aspect,
      h = s + c / aspect
    const xmax = this.halfW - 0.022,
      ymin = -this.halfH + 0.022
    const max = Math.min(1.6, (2 * xmax) / w, (this.top - ymin) / h)
    const width = MathUtils.clamp(p.width, manual ? Math.min(0.2, max) : 0, max)
    const dx = (width * w) / 2,
      dy = (width * h) / 2
    return {
      width,
      rotation: p.rotation,
      x: MathUtils.clamp(p.x, -xmax + dx, xmax - dx),
      y: MathUtils.clamp(p.y, ymin + dy, this.top - dy),
    }
  }
}
