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

export async function loadRoom(notice: (msg: string) => void) {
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
    if (baked && obj.geometry.hasAttribute('uv1')) {
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const mat of materials)
        if (mat instanceof MeshStandardMaterial) {
          mat.lightMap = baked
          mat.lightMapIntensity = Number(spawn.userData.lightScale ?? Math.PI)
        }
    }
    if (/^panel_\d\d$/.test(name)) panels.push(new Panel(obj))
  }
  panels.sort((a, b) => a.month - b.month)
  if (!baked) illuminate(root, panels)
  root.updateMatrixWorld(true)
  return {
    root,
    colliders,
    spawn,
    panels,
    fallback,
    baked: !!baked,
    origin: spawn.getWorldPosition(new Vector3()),
  }
}
