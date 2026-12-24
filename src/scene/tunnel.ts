import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Raycaster,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Color,
  DoubleSide,
} from 'three'
import type { PhotoFrame } from './photoFrame'

const TAU = Math.PI * 2
const { sin, cos, PI } = Math
const gap = 1.78
const firstDepth = 6.18
const depth = 31
const smooth = MathUtils.smoothstep
const wrap = MathUtils.euclideanModulo

function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
function surface(w: number, h: number, cpu = false) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas.getContext('2d', { willReadFrequently: cpu })!
}
function texture(c: CanvasRenderingContext2D) {
  const t = new CanvasTexture(c.canvas)
  t.colorSpace = SRGBColorSpace
  return t
}

// 多尺度噪声只在进入时生成，避免逐帧在高分辨率屏幕上计算星云。
let sky: HTMLCanvasElement | undefined
function firmament() {
  if (sky) return texture(sky.getContext('2d')!)
  const rand = random(98921)
  const w = 1080,
    h = 729
  const ctx = surface(w, h)
  const pixels = ctx.createImageData(w, h)
  const noise = surface(w, h, true)
  for (let layer = 0; layer < 7; layer++) {
    const cells = 12 << layer
    const dust = surface(cells, cells, true)
    const p = dust.createImageData(cells, cells)
    for (let i = 0; i < p.data.length; i += 4) {
      p.data[i] = rand() * 255
      p.data[i + 1] = rand() * 255
      p.data[i + 2] = rand() * 255
      p.data[i + 3] = 255
    }
    dust.putImageData(p, 0, 0)
    noise.globalAlpha = layer === 0 ? 1 : 0.48 * Math.pow(0.73, layer - 1)
    noise.drawImage(dust.canvas, 0, 0, w, h)
  }
  const cloud = noise.getImageData(0, 0, w, h).data
  const center = h / 2
  for (let v = 0; v < h; v++) {
    const y = (center - v) / center
    for (let u = 0; u < w; u++) {
      const x = (u - w / 2) / center
      const i = 4 * (u + v * w)
      const a = (cloud[i] - 128) / 92
      const b = (cloud[i + 1] - 128) / 92
      const c = (cloud[i + 2] - 128) / 92
      const radius = Math.sqrt(x * x + y * y)
      const twist = radius * 2.7 + a * 0.21
      const arm = sin(twist) * x - cos(twist) * y
      const rift = arm + b * 0.082
      const glow = 1 / (1 + radius * radius * 8)
      const mist = ((0.6 + a * 0.48 + b * 0.24 + c * 0.2) / (1 + rift * rift * 21)) * (0.26 + glow)
      const dustBand =
        (Math.max(0, 0.67 - a * 0.6 + b * 0.38) / (1 + (rift - 0.23) * (rift - 0.23) * 68)) *
        (0.17 + glow)
      const core = 1 / (1 + radius * radius * 305)
      const grain = rand() * 4 - 2
      const spread = 10 * glow + grain
      pixels.data[i] = 6 + spread + mist * 40 + dustBand * 62 + core * 169
      pixels.data[i + 1] = 10 + spread + mist * 58 + dustBand * 18 + core * 143
      pixels.data[i + 2] = 27 + spread * 2 + mist * 104 + dustBand * 68 + core * 135
      pixels.data[i + 3] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  ctx.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 3300; i++) {
    const x = rand() * w,
      y = rand() * h
    ctx.fillStyle = rand() < 0.22 ? '#ffbf78' : '#ade0ff'
    ctx.globalAlpha = rand() * 0.8
    const s = 0.27 + rand() ** 3 * 0.85
    ctx.fillRect(x, y, s, s)
  }
  ctx.globalAlpha = 1
  ctx.translate(w / 2, h / 2)
  for (const [sx, sy, colour] of [
    [0.27, 0.006, '#ffb571'],
    [0.006, 0.063, '#e8c1ae'],
    [0.035, 0.035, '#ffdb9f'],
  ] as const) {
    ctx.save()
    ctx.scale(sx, sy)
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, center)
    glow.addColorStop(0, colour)
    glow.addColorStop(0.2, colour + '67')
    glow.addColorStop(1, colour + '00')
    ctx.fillStyle = glow
    ctx.fillRect(-center, -center, h, h)
    ctx.restore()
  }
  sky = ctx.canvas
  return texture(ctx)
}

function halo() {
  const c = surface(160, 160)
  const gradient = c.createRadialGradient(80, 80, 0, 80, 80, 80)
  gradient.addColorStop(0, '#ffdaa8dd')
  gradient.addColorStop(0.52, '#e1b9904a')
  gradient.addColorStop(1, '#604a7a00')
  c.fillStyle = gradient
  c.fillRect(0, 0, 160, 160)
  return texture(c)
}

function monthTag(month: number) {
  const c = surface(384, 80)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = 'bold 52px Georgia,Songti SC,serif'
  c.fillStyle = '#ffe0a1'
  c.fillText(month + ' 月', 192, 42)
  for (const x of [16, 272]) {
    c.fillRect(x, 39, 96, 2)
    c.fillRect(x === 16 ? x : x + 88, 36, 8, 8)
  }
  return texture(c)
}

interface Clock {
  time: { value: number }
  travel: { value: number }
  size: { value: number }
}

// 细光丝、内晕和外晕共用一条三维曲面。色彩渐变在 GPU 上沿路径流动。
function silk(clock: Clock) {
  const seed = random(993)
  const xyz: number[] = [],
    tint: number[] = [],
    uv: number[] = [],
    index: number[] = []
  const steps = 155
  const colors = [
    [1, 0.57, 0.18],
    [0.22, 0.56, 1],
    [1, 0.36, 0.09],
    [0.51, 0.45, 1],
  ]
  for (let i = 0; i < 44; i++) {
    const group = i % 4
    const [r, g, b] = colors[group]
    const major = i < 4,
      middle = i >= 4 && i < 12
    const phase = (group * PI) / 2 + 0.48 + (seed() - 0.5) * (major ? 0.05 : 0.65)
    const amplitude = 0.07 + seed() * 0.22
    const frequency = 0.175 + seed() * 0.126
    const offset = seed() * TAU
    const distance = 4.75 + seed() * 1.72
    const width = major ? 0.72 : middle ? 0.16 : 0.048
    const gain = major ? 0.8 : middle ? 0.48 : 0.28
    for (let j = 0; j <= steps; j++) {
      const d = 1.8 + (54 * j) / steps
      const radius = distance + 0.52 * sin(d * 0.29 + offset)
      const angle = phase + 0.084 * d + amplitude * sin(d * frequency + offset)
      const base = xyz.length / 3
      for (const k of [-1, 1]) {
        xyz.push(
          radius * cos(angle) - k * width * sin(angle),
          radius * sin(angle) + k * width * cos(angle),
          -d,
        )
        tint.push(r * gain, g * gain, b * gain)
        uv.push(k, offset)
      }
      if (j > 0) index.push(base - 2, base - 1, base, base, base - 1, base + 1)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(xyz, 3))
  geo.setAttribute('tint', new Float32BufferAttribute(tint, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setIndex(index)
  const trail = new Mesh(
    geo,
    new ShaderMaterial({
      uniforms: { ...clock },
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      vertexShader: `
      uniform float time,travel;
      attribute vec3 tint;
      varying vec2 coord;
      varying vec3 hue;
      varying float d;
      void main(){
        coord=uv;
        d=-position.z;
        float angle=travel*.024+.042*sin(time*.32+d*.25+uv.y);
        mat2 rot=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
        vec3 p=vec3(rot*position.xy,position.z);
        hue=tint*(.65+.35*cos((d+travel)*.24+uv.y));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
      fragmentShader: `
      varying vec3 hue;
      varying vec2 coord;
      varying float d;
      void main(){
        float h=abs(coord.x);
        float v=1./(1.+30.*h)+.24*(1.-h)*(1.-h);
        float fade=smoothstep(1.8,4.2,d)*(1.-smoothstep(28.,55.,d));
        gl_FragColor=vec4(hue,v*fade);
      }`,
    }),
  )
  trail.renderOrder = -10
  return trail
}

function starfield(clock: Clock) {
  const rand = random(879123)
  const xyz: number[] = [],
    tint: number[] = [],
    size: number[] = []
  for (let i = 0; i < 2250; i++) {
    const a = rand() * TAU
    const radius = i % 4 === 0 ? 1.05 + rand() * 5 : 3 + rand() * 13
    xyz.push(cos(a) * radius, sin(a) * radius, rand() * 46)
    const hot = rand() < 0.48
    tint.push(hot ? 1 : 0.63, hot ? 0.72 : 0.82, hot ? 0.36 : 1)
    size.push(0.48 + rand() ** 4 * 2.6 + (i % 19 === 0 ? 2 : 0))
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(xyz, 3))
  geo.setAttribute('tint', new Float32BufferAttribute(tint, 3))
  geo.setAttribute('diameter', new Float32BufferAttribute(size, 1))
  const stars = new Points(
    geo,
    new ShaderMaterial({
      uniforms: { ...clock },
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      vertexShader: `
      uniform float time,travel,size;
      attribute vec3 tint;
      attribute float diameter;
      varying vec3 hue;
      varying float gain;
      void main(){
        float d=mod(position.z-travel,46.);
        vec3 p=vec3(position.xy+.055*sin(time*.65+position.yx+position.z),-d);
        vec4 q=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*q;
        gl_PointSize=clamp(size*diameter*14./max(1.3,-q.z),1.4,35.);
        gain=(.64+.36*sin(time*1.25+position.z*34.8))*smoothstep(.9,3.,d)*(1.-smoothstep(23.,46.,d));
        hue=tint;
      }`,
      fragmentShader: `
      varying vec3 hue;
      varying float gain;
      void main(){
        vec2 p=abs(gl_PointCoord-.5)*2.;
        float r=length(p);
        float radial=exp(-r*r*5.);
        float point=exp(-r*r*32.);
        float rays=exp(-min(p.x,p.y)*21.)*max(0.,1.-r);
        gl_FragColor=vec4(hue,gain*(radial*.33+point+ .6*rays));
      }`,
    }),
  )
  stars.frustumCulled = false
  stars.renderOrder = -8
  return stars
}

type CardMesh = Mesh<BufferGeometry, MeshBasicMaterial>
interface Memory {
  group: Group
  photo: CardMesh
  light: CardMesh
  tag: CardMesh
  frame?: PhotoFrame
  slot: number
}

// 交错的八个方位。前后相邻的照片落在不同侧，始终留出中心视野。
const angles = [2.78, -0.37, 1.12, -2.03, 2.02, -1.12, 0.37, -2.78]
const count = Math.ceil(depth / gap) + 2

export class Tunnel {
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(60, 1, 0.08, 130)
  private readonly clock: Clock = { time: { value: 0 }, travel: { value: 0 }, size: { value: 1 } }
  private readonly stars = starfield(this.clock)
  private readonly rays = silk(this.clock)
  private readonly canvas = firmament()
  private readonly glow = halo()
  private readonly plate = new PlaneGeometry()
  private readonly background = new Mesh(
    this.plate,
    new MeshBasicMaterial({ map: this.canvas, toneMapped: false, depthWrite: false }),
  )
  private readonly labels = new Map<number, CanvasTexture>()
  private readonly memories: Memory[] = []
  private readonly frames: PhotoFrame[]
  private readonly ray = new Raycaster()
  private readonly mouse = new Vector2()
  private width = 1
  private height = 1
  private pitch = 0
  private yaw = 0
  private position = 0
  private speed = 0
  private focus: PhotoFrame | undefined
  private readonly period: number

  constructor(frames: PhotoFrame[]) {
    this.frames = frames.slice().sort((a, b) => a.data.month - b.data.month)
    this.period = Math.max(9, this.frames.length)
    this.scene.background = new Color(0x070c20)
    this.background.position.z = -63
    this.background.renderOrder = -25
    this.scene.add(this.background, this.stars, this.rays)
    for (const frame of this.frames) {
      if (!this.labels.has(frame.data.month))
        this.labels.set(frame.data.month, monthTag(frame.data.month))
    }
    for (let i = 0; i < count; i++) {
      const group = new Group()
      const card = (map: CanvasTexture | null = null) =>
        new Mesh(
          this.plate,
          new MeshBasicMaterial({
            map,
            transparent: true,
            toneMapped: false,
            depthWrite: false,
          }),
        )
      const photo = card(),
        light = card(this.glow),
        tag = card()
      light.material.blending = AdditiveBlending
      photo.material.alphaTest = 0.001
      group.add(light, photo, tag)
      this.scene.add(group)
      this.memories.push({ group, photo, light, tag, slot: -1 })
    }
    this.resize(innerWidth, innerHeight)
  }
  get progress() {
    return wrap(this.position, this.period) / this.period
  }
  get month() {
    if (!this.frames.length) return 0
    const i = Math.floor(this.progress * this.frames.length + 0.000001) % this.frames.length
    return this.frames[i].data.month
  }
  resize(w: number, h: number) {
    this.width = Math.max(1, w)
    this.height = Math.max(1, h)
    this.camera.aspect = this.width / this.height
    this.camera.updateProjectionMatrix()
    this.clock.size.value = (Math.min(devicePixelRatio, 2) * this.height) / 410
    const scale = Math.max(112, this.camera.aspect * 83)
    this.background.scale.set((scale * 1600) / 1080, scale, 1)
    this.update(0, 0)
  }
  jump(month: number) {
    const index = this.frames.findIndex((f) => f.data.month === month)
    if (index < 0) return
    this.position = (index * this.period) / this.frames.length
    this.speed = this.pitch = this.yaw = 0
    this.focus = undefined
    this.update(0, 0)
  }
  look(dx: number, dy: number) {
    const limit = Math.min(0.39, this.camera.aspect * 0.43)
    this.yaw = MathUtils.clamp(this.yaw - dx * 0.0018, -limit, limit)
    this.pitch = MathUtils.clamp(this.pitch - dy * 0.0018, -0.28, 0.28)
    this.focus = undefined
  }
  pick(x: number, y: number) {
    this.mouse.set((2 * x) / this.width - 1, 1 - (2 * y) / this.height)
    this.ray.setFromCamera(this.mouse, this.camera)
    this.focus = undefined
    const shown = this.memories.filter((m) => m.group.visible && m.photo.material.opacity > 0.17)
    for (const hit of this.ray.intersectObjects(
      shown.map((m) => m.photo),
      false,
    )) {
      const card = shown.find((m) => m.photo === hit.object)
      if (card?.frame) {
        this.focus = card.frame
        break
      }
    }
    return this.focus
  }
  update(dt: number, forward: number) {
    const step = Math.min(dt, 0.2)
    const target = forward * 1.55
    this.speed += (target - this.speed) * (1 - Math.exp(-step * 8))
    const distance = this.speed * step
    this.position += distance
    this.clock.time.value += step
    this.clock.travel.value += distance * gap
    const time = this.clock.time.value
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
    this.camera.updateMatrixWorld()
    this.background.quaternion.copy(this.camera.quaternion)
    const aspect = Math.min(2.1, this.camera.aspect)
    const spread = aspect / 1.67
    const size = Math.min(1, 0.16 + spread * 0.87)
    const n = this.frames.length
    const spacing = this.period / Math.max(1, n)
    const cursor = this.position / spacing
    for (let i = 0; i < count; i++) {
      const slot = Math.floor(cursor) + i - 1
      const memory = this.memories[wrap(slot, count)]
      const { group, photo, light, tag } = memory
      const d = firstDepth + (slot - cursor) * gap * spacing
      group.visible = !!n && d > firstDepth - gap && d < depth
      if (!group.visible) continue
      const index = wrap(slot, n)
      const frame = this.frames[index]
      const layout = wrap(slot, angles.length)
      const angle = angles[layout]
      const phase = time * 0.67 + slot * 2.87
      const alpha = smooth(d, firstDepth - gap, firstDepth) * (1 - smooth(d, 20, depth))
      const t = (d - firstDepth) / depth
      const x = cos(angle) * 3.67 * spread
      const y = sin(angle) * 2.67
      const arc = 0.09 * sin(phase) + 0.18 * sin(phase * 0.5)
      const scale = 1 - t * 0.38
      group.position.set(x + arc * spread * 0.42, y + 0.09 * cos(phase), -d)
      group.rotation.set(
        (y * 0.22) / d,
        (-x * 0.57) / d,
        0.105 * cos(slot * 12.346 + 1) + 0.027 * sin(phase),
        'YXZ',
      )
      const w = Math.min(2.78, 2.6 * frame.aspect, 2.37 * Math.sqrt(frame.aspect / 1.2)) * size * scale
      const h = w / frame.aspect
      const focus = frame === this.focus ? 1.055 : 1
      const fScale = (1 - 0.14 * (1 - alpha)) * focus
      group.scale.setScalar(fScale)
      if (memory.frame !== frame || memory.slot !== slot) {
        memory.frame = frame
        memory.slot = slot
        // 与展板共用真实轮廓，鼠标可以穿过圆形、心形相框外的透明区域。
        photo.geometry = frame.body.geometry
        if (!photo.material.map) photo.material.needsUpdate = true
        photo.material.map = frame.body.material.map
        if (!tag.material.map) tag.material.needsUpdate = true
        tag.material.map = this.labels.get(frame.data.month)!
        tag.visible = frame.data.month !== this.frames[wrap(index - 1, n)].data.month || index === 0
      }
      photo.scale.set(w, h, 0.022 * size)
      photo.material.opacity = alpha * (1 - 0.25 * t)
      light.scale.set(w * 2.25, h * 2.25, 1)
      light.position.z = -0.036
      light.material.opacity = alpha * (frame === this.focus ? 1 : 0.6)
      const labelSize = Math.max(0.72, size)
      tag.scale.set(1.12 * labelSize, 0.233 * labelSize, 1)
      tag.position.set(0, -h / 2 - 0.22 * labelSize, 0)
      tag.material.opacity = alpha * (1 - smooth(d, 11, 20))
      group.updateMatrixWorld()
    }
  }
  dispose() {
    this.stars.material.dispose()
    this.stars.geometry.dispose()
    this.rays.material.dispose()
    this.rays.geometry.dispose()
    this.background.material.dispose()
    this.glow.dispose()
    this.canvas.dispose()
    for (const label of this.labels.values()) label.dispose()
    this.plate.dispose()
    for (const { photo, light, tag } of this.memories) {
      photo.material.dispose()
      light.material.dispose()
      tag.material.dispose()
    }
    this.scene.clear()
  }
}
