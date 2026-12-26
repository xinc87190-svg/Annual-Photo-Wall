import {
  Group,
  Mesh,
  BoxGeometry,
  MeshStandardMaterial,
  MeshBasicMaterial,
  PlaneGeometry,
  Object3D,
  SpotLight,
  HemisphereLight,
  CanvasTexture,
  SRGBColorSpace,
  Box3,
  Color,
  Texture,
  Vector3,
  DoubleSide,
  LinearFilter,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { light, room } from 'virtual:gallery'
import { windowView } from '../data/art'
import { unpack, two, MONTHS } from '../data/photos'
import { Panel } from './panel'
import { finishGramophone } from './metal'

function fallbackRoom() {
  const root = new Group()
  function box(
    name: string,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    solid = false,
  ) {
    const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshStandardMaterial({ color, roughness: 0.83 }))
    mesh.name = name
    mesh.position.set(x, y, z)
    root.add(mesh)
    if (solid) {
      const collider = mesh.clone()
      collider.name = 'collider_' + name
      root.add(collider)
    }
    return mesh
  }
  box('floor', 0xbc8961, 0, -0.04, 0, 16, 0.08, 8)
  for (let j = -19; j <= 19; ++j) box('joint', 0x876447, 0, 0, j * 0.2, 16, 0.001, 0.004)
  box('ceiling', 0xf8f1e7, 0, 3.25, 0, 16, 0.1, 8)
  box('entry', 0xe6dac5, -8.05, 1.6, 0, 0.1, 3.2, 8, true)
  box('window', 0xf3ead9, 8.06, 1.6, 0, 0.1, 3.2, 8, true)
  const view = new Mesh(new PlaneGeometry(6.8, 3), new MeshBasicMaterial())
  view.name = 'window_view'
  view.rotation.y = -Math.PI / 2
  view.position.set(8, 1.55, 0)
  root.add(view)
  for (let j = -3; j <= 3; ++j) box('mullion', 0x644132, 7.96, 1.55, (j * 6.8) / 6, 0.05, 3, 0.048)
  for (const s of [1, -1]) {
    box('wall' + s, 0xf4e9d7, 0, 1.6, -4.05 * s, 16, 3.2, 0.1, true)
    box('skirting', 0x79452a, 0, 0.065, -3.97 * s, 16, 0.13, 0.06)
    box('rail', 0x39271e, 0, 3.12, -2.55 * s, 15, 0.04, 0.055)
    box('bench' + s, 0xa26a3b, s * 1.9, 0.43, -1.8 * s, 2, 0.09, 0.56, true)
    for (const u of [-1, 1]) box('legs', 0x463b2d, s * 1.9 + u * 0.8, 0.2, -1.8 * s, 0.1, 0.4, 0.52)
  }
  for (const m of MONTHS) {
    const x = ((m <= 6 ? m - 1 : 12 - m) - 2.5) * 2.6,
      s = m <= 6 ? 1 : -1
    const mesh = box('panel_' + two(m), 0xb5a997, x, 1.7, -s * 3.97, 2.4, 2.2, 0.06, true)
    mesh.userData.month = m
    const title = new Mesh(new PlaneGeometry(0.6, 0.18), new MeshBasicMaterial())
    title.name = 'title_' + two(m)
    title.position.set(x, 2.675, -s * 3.937)
    if (s < 0) title.rotation.y = Math.PI
    root.add(title)
    box('lamp_' + m, 0x514337, x, 3.01, -s * 2.55, 0.12, 0.21, 0.19)
  }
  const spawn = new Object3D()
  spawn.name = 'spawn'
  spawn.position.set(-7.35, 1.6, 0)
  spawn.rotation.y = -Math.PI / 2
  root.add(spawn)
  return root
}

function titlePlate(month: number) {
  const canvas = document.createElement('canvas')
  canvas.width = 600
  canvas.height = 180
  const c = canvas.getContext('2d')!
  c.fillStyle = '#f6ebd7'
  c.fillRect(0, 0, 600, 180)
  c.fillStyle = '#553623'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = 'bold 108px Georgia, "Songti SC", "SimSun", serif'
  c.fillText(month + '月', 300, 96)
  for (const x of [100, 424]) {
    c.fillStyle = '#aa794e'
    c.fillRect(x, 89, 76, 3)
  }
  return canvas
}
function spaced(c: CanvasRenderingContext2D, text: string, x: number, y: number, gap: number) {
  const widths = [...text].map((ch) => c.measureText(ch).width)
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * (text.length - 1)
  let cursor = x - total / 2
  const align = c.textAlign
  c.textAlign = 'left'
  ;[...text].forEach((ch, i) => {
    c.fillText(ch, cursor, y)
    cursor += widths[i] + gap
  })
  c.textAlign = align
}
function sparkle(c: CanvasRenderingContext2D, x: number, y: number, size: number) {
  c.beginPath()
  c.moveTo(x, y - size)
  c.quadraticCurveTo(x, y, x + size, y)
  c.quadraticCurveTo(x, y, x, y + size)
  c.quadraticCurveTo(x, y, x - size, y)
  c.quadraticCurveTo(x, y, x, y - size)
  c.fill()
}
// 音乐角墙上的两幅复古装饰画：1 年度音乐会（暖色海报），2 夜曲（拱窗夜色）。
function posterPlate(kind: number) {
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 640
  const c = canvas.getContext('2d')!
  c.textAlign = 'center'
  c.textBaseline = 'alphabetic'
  if (kind === 1) {
    c.fillStyle = '#efe3ca'
    c.fillRect(0, 0, 480, 640)
    const grad = c.createLinearGradient(0, 0, 0, 640)
    grad.addColorStop(0, '#f6ecd8')
    grad.addColorStop(1, '#e7d7b8')
    c.fillStyle = grad
    c.fillRect(0, 0, 480, 640)
    c.strokeStyle = '#5b4230'
    c.lineWidth = 6
    c.strokeRect(26, 26, 428, 588)
    c.lineWidth = 2
    c.strokeRect(40, 40, 400, 560)
    c.fillStyle = '#7a5233'
    c.font = '600 18px Georgia, "Times New Roman", serif'
    c.fillText('A N N U A L   C O N C E R T', 240, 100)
    c.fillStyle = '#4a3222'
    c.font = '700 60px "Songti SC", "STSong", "SimSun", serif'
    spaced(c, '年度音乐会', 240, 178, 12)
    c.strokeStyle = '#a4542f'
    c.lineWidth = 3
    c.beginPath()
    c.moveTo(118, 206)
    c.lineTo(214, 206)
    c.moveTo(266, 206)
    c.lineTo(362, 206)
    c.stroke()
    c.fillStyle = '#a4542f'
    c.beginPath()
    c.moveTo(240, 198)
    c.lineTo(248, 206)
    c.lineTo(240, 214)
    c.lineTo(232, 206)
    c.closePath()
    c.fill()
    // 中央拱窗：暖阳、声波与层叠山丘
    c.save()
    c.beginPath()
    c.rect(94, 238, 292, 204)
    c.clip()
    c.fillStyle = '#ecd4a4'
    c.fillRect(94, 238, 292, 204)
    c.fillStyle = '#c9853f'
    c.beginPath()
    c.arc(240, 342, 50, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = '#a4542f'
    c.lineWidth = 3
    for (const radius of [64, 76, 88]) {
      c.beginPath()
      c.arc(240, 342, radius, Math.PI * 1.08, Math.PI * 1.92)
      c.stroke()
    }
    c.fillStyle = '#b6824f'
    c.beginPath()
    c.ellipse(150, 428, 96, 74, 0, 0, Math.PI * 2)
    c.ellipse(330, 430, 110, 84, 0, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#7d6748'
    c.beginPath()
    c.ellipse(240, 452, 118, 72, 0, 0, Math.PI * 2)
    c.ellipse(104, 456, 80, 60, 0, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#3f4f3f'
    c.beginPath()
    c.ellipse(196, 486, 100, 54, 0, 0, Math.PI * 2)
    c.ellipse(360, 490, 84, 48, 0, 0, Math.PI * 2)
    c.fill()
    c.restore()
    c.strokeStyle = '#5b4230'
    c.lineWidth = 4
    c.strokeRect(94, 238, 292, 204)
    // 音符点缀
    c.fillStyle = '#a4542f'
    for (const [nx, ny, s] of [
      [132, 300, 1],
      [352, 292, 0.85],
    ] as const) {
      c.save()
      c.translate(nx, ny)
      c.scale(s, s)
      c.beginPath()
      c.ellipse(0, 0, 9, 6.5, -0.35, 0, Math.PI * 2)
      c.fill()
      c.fillRect(7, -30, 3.5, 30)
      c.beginPath()
      c.moveTo(10.5, -30)
      c.quadraticCurveTo(24, -24, 22, -12)
      c.quadraticCurveTo(18, -20, 10.5, -21)
      c.closePath()
      c.fill()
      c.restore()
    }
    c.fillStyle = '#5b3f2a'
    c.font = '600 22px "Songti SC", "SimSun", serif'
    spaced(c, '留声机里的这一年', 240, 496, 4)
    c.fillStyle = '#8a5f3c'
    c.font = 'italic 17px Georgia, "Times New Roman", serif'
    c.fillText('Anno 2026  ·  Private Exhibition', 240, 528)
    c.fillStyle = '#a4542f'
    c.beginPath()
    c.moveTo(190, 556)
    c.lineTo(240, 550)
    c.lineTo(290, 556)
    c.lineTo(240, 562)
    c.closePath()
    c.fill()
  } else {
    c.fillStyle = '#f0e4cc'
    c.fillRect(0, 0, 480, 640)
    c.strokeStyle = '#5b4230'
    c.lineWidth = 6
    c.strokeRect(26, 26, 428, 588)
    c.lineWidth = 2
    c.strokeRect(40, 40, 400, 560)
    c.fillStyle = '#7a5233'
    c.font = '600 17px Georgia, "Times New Roman", serif'
    c.fillText('N I G H T   P I E C E', 240, 98)
    // 拱窗夜色
    const arch = () => {
      c.beginPath()
      c.moveTo(118, 470)
      c.lineTo(118, 268)
      c.arc(240, 268, 122, Math.PI, 0)
      c.lineTo(362, 470)
      c.closePath()
    }
    c.save()
    arch()
    c.clip()
    const sky = c.createLinearGradient(0, 146, 0, 470)
    sky.addColorStop(0, '#1f3340')
    sky.addColorStop(1, '#3d5762')
    c.fillStyle = sky
    c.fillRect(110, 130, 260, 350)
    c.fillStyle = '#f1dfae'
    c.beginPath()
    c.arc(292, 238, 42, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#e4d09a'
    c.beginPath()
    c.arc(278, 228, 8, 0, Math.PI * 2)
    c.arc(306, 250, 5, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#f6ebc8'
    const stars: [number, number, number][] = [
      [152, 206, 5],
      [196, 172, 3],
      [224, 214, 2.4],
      [176, 262, 2],
      [336, 190, 4],
      [258, 168, 2.2],
      [146, 316, 2.2],
      [330, 300, 2.4],
    ]
    for (const [sx, sy, size] of stars) sparkle(c, sx, sy, size)
    c.fillStyle = '#2d4a49'
    c.beginPath()
    c.ellipse(150, 458, 96, 62, 0, 0, Math.PI * 2)
    c.ellipse(336, 462, 108, 70, 0, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#213b3b'
    c.beginPath()
    c.ellipse(240, 482, 120, 50, 0, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#14292a'
    c.beginPath()
    c.ellipse(190, 506, 110, 40, 0, 0, Math.PI * 2)
    c.ellipse(346, 512, 84, 36, 0, 0, Math.PI * 2)
    c.fill()
    c.restore()
    arch()
    c.strokeStyle = '#b88a52'
    c.lineWidth = 5
    c.stroke()
    c.fillStyle = '#4a3222'
    c.font = '700 58px "Songti SC", "STSong", "SimSun", serif'
    spaced(c, '夜曲', 240, 548, 26)
    c.fillStyle = '#8a5f3c'
    c.font = 'italic 18px Georgia, "Times New Roman", serif'
    c.fillText('N O C T U R N E', 240, 580)
  }
  return canvas
}
function paint(mesh: Mesh, canvas: HTMLCanvasElement, flipY: boolean) {
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.flipY = flipY
  map.anisotropy = 8
  mesh.material = new MeshBasicMaterial({ map, side: DoubleSide, toneMapped: false })
}
async function readLightMap() {
  const blob = new Blob([unpack(light)], { type: 'image/png' })
  const map = new Texture(await createImageBitmap(blob, { colorSpaceConversion: 'none' }))
  map.channel = 1
  map.generateMipmaps = false
  map.minFilter = LinearFilter
  map.colorSpace = SRGBColorSpace
  map.flipY = false
  map.needsUpdate = true
  return map
}
function illuminate(root: Group, panels: Panel[]) {
  root.add(new HemisphereLight(new Color(0xfff1dd), new Color(0xf5d1aa), 1.85))
  for (const panel of panels) {
    const spot = new SpotLight(0xffe4be, 6.2, 4.8, 0.86, 0.86, 2)
    spot.position.copy(panel.center).addScaledVector(panel.normal, 1.4)
    spot.position.y += 1.35
    spot.target.position.copy(panel.center)
    root.add(spot, spot.target)
  }
}

export async function loadRoom(notice: (msg: string) => void, reflections = true) {
  let root: Group,
    fallback = false
  try {
    if (!room) throw Error()
    root = (await new GLTFLoader().parseAsync(unpack(room), '')).scene
    if (!root.getObjectByName('spawn') || MONTHS.some((m) => !root.getObjectByName('panel_' + two(m))))
      throw Error()
  } catch {
    fallback = true
    root = fallbackRoom()
    notice('正在使用简化展厅，生成模型后将自动切换')
  }
  root.updateMatrixWorld(true)
  const spawn = root.getObjectByName('spawn')!
  let baked: Texture | undefined
  if (spawn.userData.lightmap && light) {
    try {
      baked = await readLightMap()
    } catch {
      notice('光照图无法读取，已切换为实时灯光')
    }
  }
  const colliders: Box3[] = [],
    panels: Panel[] = []
  const gramophoneParts: Mesh[] = [],
    records: Mesh[] = []
  const nodes: Mesh[] = []
  root.traverse((obj) => {
    if (obj instanceof Mesh) nodes.push(obj)
  })
  for (const obj of nodes) {
    const name = obj.name
    if (name.startsWith('collider_')) {
      colliders.push(new Box3().setFromObject(obj))
      obj.visible = false
      continue
    }
    if (name === 'window_view') {
      paint(obj, windowView(), fallback)
      continue
    }
    if (name.startsWith('title_')) {
      paint(obj, titlePlate(Number(name.slice(6))), fallback)
      continue
    }
    if (name === 'poster_1' || name === 'poster_2') {
      paint(obj, posterPlate(name === 'poster_1' ? 1 : 2), false)
      continue
    }
    if (baked && obj.geometry.hasAttribute('uv1')) {
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const mat of materials)
        if (mat instanceof MeshStandardMaterial) {
          mat.lightMap = baked
          mat.lightMapIntensity = Number(spawn.userData.lightScale ?? Math.PI)
        }
    }
    if (/^panel_\d\d$/.test(name)) panels.push(new Panel(obj))
    if (name.startsWith('gramophone_') || name === 'console') gramophoneParts.push(obj)
    if (name === 'gramophone_record' || name === 'gramophone_label') records.push(obj)
  }
  if (reflections) finishGramophone(gramophoneParts)
  panels.sort((a, b) => a.month - b.month)
  if (!baked) illuminate(root, panels)
  root.updateMatrixWorld(true)
  return {
    root,
    colliders,
    spawn,
    panels,
    gramophone: gramophoneParts.length ? { parts: gramophoneParts, records } : undefined,
    fallback,
    baked: !!baked,
    origin: spawn.getWorldPosition(new Vector3()),
  }
}
