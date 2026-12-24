import { type PerspectiveCamera, Vector3 } from 'three'
import type { FrameShape } from '../data/photos'
import type { Editor } from '../interaction/edit'
import { el, syncDimensions } from './overlay'

export function bindSizing(editor: Editor, camera: PerspectiveCamera) {
  const grip = el('handle')
  const lock = el('lock')
  let locked = true
  function setLock(on: boolean) {
    locked = on
    lock.setAttribute('aria-pressed', String(on))
    lock.title = on ? '宽高比已锁定，点击解锁' : '可分别调整宽高，点击锁定比例'
  }
  lock.onclick = () => setLock(!locked)
  el('shape').onchange = () => {
    const shape = el<HTMLSelectElement>('shape').value as FrameShape
    setLock(shape !== 'custom')
    editor.shape(shape)
  }
  el('size').oninput = () => editor.size(el<HTMLInputElement>('size').valueAsNumber / 100)
  for (const id of ['heightCm', 'widthCm']) {
    const input = el<HTMLInputElement>(id)
    input.onchange = () => {
      const f = editor.selected
      if (!f) return
      const value = input.valueAsNumber / 100
      if (!Number.isFinite(value) || value <= 0) return syncDimensions(f)
      const w = id === 'widthCm' ? value : f.pose.width
      const h = id === 'heightCm' ? value : f.pose.width / f.aspect
      if (locked) editor.size(id === 'widthCm' ? w : h * f.aspect)
      else editor.size(Math.min(1.6, Math.max(0.2, w)), h)
    }
  }
  function toScreen(p: Vector3) {
    p.project(camera)
    return { x: (innerWidth * (1 + p.x)) / 2, y: (innerHeight * (1 - p.y)) / 2, z: p.z }
  }
  let drag: { x: number; y: number; length: number; width: number } | undefined
  grip.onpointerdown = (e) => {
    const f = editor.selected
    if (!f) return
    grip.setPointerCapture(e.pointerId)
    const { x, y } = toScreen(f.group.getWorldPosition(new Vector3()))
    drag = { x, y, length: Math.max(1, Math.hypot(x - e.clientX, y - e.clientY)), width: f.pose.width }
  }
  grip.onpointermove = (e) => {
    const f = editor.selected
    if (!drag || !f) return
    const width = (drag.width * Math.hypot(e.clientX - drag.x, e.clientY - drag.y)) / drag.length
    f.place({ ...f.pose, width }, true)
    syncDimensions(f)
  }
  grip.onlostpointercapture = () => {
    if (drag && editor.selected) editor.size(editor.selected.pose.width)
    drag = undefined
  }
  el('unselect').onclick = () => editor.select()
  // 将轮廓右下方的拖动手柄从相框局部空间投影到屏幕。
  return () => {
    const f = editor.selected
    if (!f) {
      grip.hidden = true
      return
    }
    const factor = f.shape === 'round' ? 0.71 : f.shape === 'heart' ? 0.56 : 1
    const p = toScreen(
      f.group.localToWorld(
        new Vector3((factor * f.pose.width) / 2, (-factor * f.pose.width) / (2 * f.aspect), 0.012),
      ),
    )
    grip.hidden =
      !drag && (p.z > 1 || p.z < 0 || p.x < 0 || p.x > innerWidth || p.y < 0 || p.y > innerHeight)
    grip.style.left = p.x + 'px'
    grip.style.top = p.y + 'px'
  }
}
