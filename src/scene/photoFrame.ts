import {
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
} from 'three'
import type { Entry, FrameShape, Placement, Style } from '../data/photos'
import type { Panel } from './panel'

function surface(w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas.getContext('2d')!
}
function texture(canvas: HTMLCanvasElement) {
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 4
  return map
}

// 顶点、纸面、边框与阴影共用轮廓。曲线相框用真正的挤出网格，射线可穿过透明角。
type Contour = 'rect' | 'round' | 'arch' | 'heart'
function contourFor(shape: FrameShape): Contour {
  return shape === 'round' || shape === 'arch' || shape === 'heart' ? shape : 'rect'
}
const curves = 24
function contour(kind: Contour) {
  const path = new Shape()
  if (kind === 'round') {
    path.absarc(0, 0, 0.5, 0, Math.PI * 2, false)
  } else if (kind === 'arch') {
    path.moveTo(-0.5, -0.5)
    path.lineTo(0.5, -0.5)
    path.lineTo(0.5, 0.125)
    path.absellipse(0, 0.125, 0.5, 0.375, 0, Math.PI, false, 0)
    path.closePath()
  } else if (kind === 'heart') {
    path.moveTo(0, -0.5)
    path.bezierCurveTo(-0.115, -0.39, -0.5, -0.135, -0.5, 0.19)
    path.bezierCurveTo(-0.5, 0.38, -0.38, 0.5, -0.235, 0.5)
    path.bezierCurveTo(-0.135, 0.5, -0.062, 0.444, 0, 0.342)
    path.bezierCurveTo(0.062, 0.444, 0.135, 0.5, 0.235, 0.5)
    path.bezierCurveTo(0.38, 0.5, 0.5, 0.38, 0.5, 0.19)
    path.bezierCurveTo(0.5, -0.135, 0.115, -0.39, 0, -0.5)
  } else {
    path.moveTo(-0.5, -0.5)
    path.lineTo(0.5, -0.5)
    path.lineTo(0.5, 0.5)
    path.lineTo(-0.5, 0.5)
    path.closePath()
  }
  return path
}
const profiles = {
  rect: contour('rect'),
  round: contour('round'),
  arch: contour('arch'),
  heart: contour('heart'),
}
function frameMesh(kind: Contour): BufferGeometry {
  if (kind === 'rect') {
    const box = new BoxGeometry()
    const uv = box.getAttribute('uv')
    for (let i = 0; i < 16; ++i) uv.setXY(i, 0.005, 0.005)
    return box
  }
  const geo = new ExtrudeGeometry(profiles[kind], {
    curveSegments: curves,
    depth: 1,
    bevelEnabled: false,
  })
  geo.translate(0, 0, -0.5)
  const pos = geo.getAttribute('position'),
    uv = geo.getAttribute('uv'),
    normal = geo.getAttribute('normal')
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(normal.getZ(i)) > 0.9) uv.setXY(i, pos.getX(i) + 0.5, pos.getY(i) + 0.5)
    else uv.setXY(i, 0.5, 0.013)
  }
  return geo
}
function outlineMesh(kind: Contour): BufferGeometry {
  return kind === 'rect' ? new PlaneGeometry() : new ShapeGeometry(profiles[kind], curves)
}
function paper(kind: Contour, x: number, y: number, w: number, h: number) {
  const p = new Path2D()
  if (kind === 'rect') p.rect(x, y, w, h)
  else {
    for (const v of profiles[kind].getPoints(curves)) p.lineTo(x + w * (0.5 + v.x), y + h * (0.5 - v.y))
    p.closePath()
  }
  return p
}

// 动态照片角标：所有相框共用同一份圆形播放徽章。
let badgeGeometry: CircleGeometry | undefined
let badgeMaterial: MeshBasicMaterial | undefined
function badge() {
  if (!badgeGeometry) {
    badgeGeometry = new CircleGeometry(0.5, 32)
    const ctx = surface(128, 128)
    ctx.beginPath()
    ctx.arc(64, 64, 58, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(28,20,14,.8)'
    ctx.fill()
    ctx.lineWidth = 5
    ctx.strokeStyle = 'rgba(255,244,224,.92)'
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(52, 40)
    ctx.lineTo(92, 64)
    ctx.lineTo(52, 88)
    ctx.closePath()
    ctx.fillStyle = '#fff4e0'
    ctx.fill()
    badgeMaterial = new MeshBasicMaterial({
      map: texture(ctx.canvas),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
  }
  return { geometry: badgeGeometry, material: badgeMaterial! }
}

// 最多四张共享的低分辨率阴影，缩放和移动不会创建新阴影纹理。
const shadows = new Map<Contour, CanvasTexture>()
function shade(kind: Contour) {
  const cached = shadows.get(kind)
  if (cached) return cached
  const ctx = surface(192, 192)
  ctx.filter = 'blur(5px)'
  ctx.fillStyle = 'rgba(44,25,12,.49)'
  ctx.fill(paper(kind, 14, 16, 164, 164))
  const map = texture(ctx.canvas)
  shadows.set(kind, map)
  return map
}

function frameRatio(shape: FrameShape, image: HTMLCanvasElement, style: Style, custom?: number) {
  switch (shape) {
    case 'square':
    case 'round':
      return 1
    case 'heart':
      return 1.1
    case 'arch':
    case 'portrait':
      return 3 / 4
    case 'landscape':
      return 4 / 3
    case 'custom':
      return custom && Number.isFinite(custom) ? Math.min(4, Math.max(0.25, custom)) : 1
    default: {
      const b = style === 'instant' ? 0.048 : 0.061
      const bottom = style === 'instant' ? 0.163 : b
      return Math.min(
        2.65,
        Math.max(0.52, 1 / (((1 - 2 * b) * image.height) / image.width + b + bottom)),
      )
    }
  }
}

function mounted(image: HTMLCanvasElement, style: Style, shape: FrameShape, ratio: number) {
  const kind = contourFor(shape)
  const edge = Math.max(256, Math.min(1600, Math.max(image.width, image.height) * 1.13))
  const ctx = surface(Math.round(edge * Math.min(1, ratio)), Math.round(edge * Math.min(1, 1 / ratio)))
  const { width: w, height: h } = ctx.canvas
  const unit = shape === 'natural' ? w : Math.min(w, h)
  const inset = (v: number) => paper(kind, v, v, w - 2 * v, h - 2 * v)
  const stock = style === 'instant' ? '#fffbf0' : '#faf6eb'
  ctx.fillStyle = stock
  ctx.fill(inset(0))
  if (style !== 'instant') {
    const wood = style === 'wood'
    const bevel = unit * (kind === 'rect' ? 0.022 : 0.036)
    const grain = ctx.createLinearGradient(0, 0, w, h)
    grain.addColorStop(0, wood ? '#a47043' : '#fffef8')
    grain.addColorStop(0.45, wood ? '#774629' : '#eae4da')
    grain.addColorStop(0.82, wood ? '#965f38' : '#fffef9')
    grain.addColorStop(1, wood ? '#613522' : '#e2d9ca')
    const bands: [number, CanvasGradient | string][] = [
      [0, wood ? '#4d3020' : '#bcae98'],
      [0.1, wood ? '#c69864' : '#ffffff'],
      [0.21, grain],
      [0.78, wood ? '#5b3420' : '#cfc4b1'],
      [0.89, wood ? '#c39c69' : '#ede6d6'],
      [1, stock],
    ]
    for (const [offset, color] of bands) {
      ctx.fillStyle = color
      ctx.fill(inset(bevel * offset))
    }
  }
  const instant = style === 'instant'
  const b = unit * (instant ? 0.048 : kind === 'rect' ? 0.061 : 0.078)
  const bottom = instant && kind === 'rect' ? unit * 0.163 : b
  const iw = w - 2 * b,
    ih = h - b - bottom
  // 原比例保留完整画面，其余形状用等比居中裁切，原图数据不修改。
  const scale = (shape === 'natural' ? Math.min : Math.max)(iw / image.width, ih / image.height)
  const dw = image.width * scale,
    dh = image.height * scale
  ctx.save()
  const aperture = paper(kind, b, b, iw, ih)
  ctx.clip(aperture)
  ctx.drawImage(image, b + (iw - dw) / 2, b + (ih - dh) / 2, dw, dh)
  ctx.strokeStyle = 'rgba(63,42,15,.24)'
  ctx.lineWidth = Math.max(2, unit * 0.006)
  ctx.stroke(aperture)
  ctx.restore()
  return texture(ctx.canvas)
}

export class PhotoFrame {
  readonly group = new Group()
  readonly body: Mesh<BufferGeometry, MeshBasicMaterial>
  private readonly shade: Mesh<PlaneGeometry, MeshBasicMaterial>
  private readonly outline: Mesh<BufferGeometry, MeshBasicMaterial>
  private readonly badge?: Mesh<CircleGeometry, MeshBasicMaterial>
  pose: Placement = { x: 0, y: 0, width: 0.5, rotation: 0 }
  get style(): Style {
    return this.data.style ?? 'white'
  }
  get shape(): FrameShape {
    return this.data.shape ?? 'natural'
  }
  get aspect() {
    return frameRatio(this.shape, this.image, this.style, this.data.ratio)
  }
  constructor(
    readonly panel: Panel,
    readonly data: Entry,
    readonly image: HTMLCanvasElement,
  ) {
    this.group.name = 'photo_' + data.id
    panel.frames.add(this.group)
    const kind = contourFor(this.shape)
    this.body = new Mesh(
      frameMesh(kind),
      new MeshBasicMaterial({
        map: mounted(image, this.style, this.shape, this.aspect),
        toneMapped: false,
        color: 0xfff9f1,
      }),
    )
    this.shade = new Mesh(
      new PlaneGeometry(),
      new MeshBasicMaterial({
        map: shade(kind),
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    )
    this.outline = new Mesh(
      outlineMesh(kind),
      new MeshBasicMaterial({ color: 0xffb45e, toneMapped: false }),
    )
    this.outline.visible = false
    this.group.add(this.shade, this.body, this.outline)
    if (data.motion) {
      const art = badge()
      this.badge = new Mesh(art.geometry, art.material)
      this.group.add(this.badge)
    }
  }
  place(p: Placement, manual = false) {
    this.pose = this.panel.fit(p, this.aspect, manual)
    const { x, y, width: w, rotation } = this.pose,
      h = w / this.aspect
    const sign = this.panel.sign
    this.group.rotation.set(0, sign === 1 ? 0 : Math.PI, rotation)
    this.group.position.set(x, y, this.data.placement ? sign * 0.003 : 0)
    this.body.scale.set(w, h, this.style === 'instant' ? 0.005 : 0.016)
    this.shade.scale.set(w * 1.18, h * 1.18, 1)
    this.shade.position.set(0.004, -0.012, -0.018)
    this.outline.scale.set(w + 0.024, h + 0.024, 1)
    this.outline.position.z = -0.001
    if (this.badge) {
      const size = Math.min(0.07, Math.max(0.05, Math.min(w, h) * 0.24))
      this.badge.scale.setScalar(size)
      this.badge.position.set(w / 2 - size * 0.66, -h / 2 + size * 0.66, (this.style === 'instant' ? 0.005 : 0.016) / 2 + 0.0012)
    }
    this.group.updateMatrixWorld()
  }
  highlight(visible: boolean, selected = false) {
    this.outline.visible = visible
    this.outline.material.color.set(selected ? 0xff984b : 0xffda91)
    this.body.material.color.set(visible ? 0xffffff : 0xfff9f1)
    // 选中编辑时右下角是缩放把手，先隐藏播放角标避免叠在一起。
    if (this.badge) this.badge.visible = !selected
  }
  restyle(style: Style) {
    if (this.style === style) return
    this.data.style = style
    this.refreshPrint()
  }
  reshape(shape: FrameShape, ratio?: number) {
    const old = contourFor(this.shape),
      kind = contourFor(shape)
    const next =
      shape === 'custom' ? frameRatio(shape, this.image, this.style, ratio ?? this.aspect) : undefined
    if (this.shape === shape && this.data.ratio === next) return
    this.data.shape = shape
    this.data.ratio = next
    if (old !== kind) {
      // 保留 Mesh 实例，确保已有拾取注册与拖拽引用有效。
      this.body.geometry.dispose()
      this.outline.geometry.dispose()
      this.body.geometry = frameMesh(kind)
      this.outline.geometry = outlineMesh(kind)
      this.shade.material.map = shade(kind)
    }
    this.refreshPrint()
  }
  private refreshPrint() {
    const material = this.body.material
    material.map!.dispose()
    material.map = mounted(this.image, this.style, this.shape, this.aspect)
    this.place(this.pose, true)
  }
  dispose() {
    this.group.removeFromParent()
    this.body.material.map!.dispose()
    for (const obj of [this.body, this.shade, this.outline]) {
      obj.material.dispose()
      obj.geometry.dispose()
    }
    this.image.width = this.image.height = 1
  }
}
