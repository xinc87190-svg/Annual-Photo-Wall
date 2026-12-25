import { DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three'
import type { Panel } from '../scene/panel'
import type { Picker } from './pick'

export interface Target {
  panel: Panel
  point: Vector3
}
export function bindDrop(
  pick: Picker,
  active: () => boolean,
  interrupt: () => void,
  accept: (files: File[], target: Target) => void,
  notify: (s: string) => void,
) {
  const preview = new Mesh(
    new PlaneGeometry(1, 1),
    new MeshBasicMaterial({
      color: 0xffde9d,
      transparent: true,
      depthWrite: false,
      opacity: 0.73,
      side: DoubleSide,
    }),
  )
  const clear = () => preview.removeFromParent()
  window.addEventListener('dragover', (e) => {
    e.preventDefault()
    if (!e.dataTransfer || !e.dataTransfer.types.includes('Files')) return
    interrupt()
    const hit = active() ? pick.board(e.clientX, e.clientY) : undefined
    e.dataTransfer.dropEffect = hit ? 'copy' : 'none'
    clear()
    if (!hit) return
    const { panel, point } = hit
    const p = panel.fit({ x: point.x, y: point.y, width: 0.52, rotation: 0 }, 1.35)
    panel.frames.add(preview)
    preview.position.set(p.x, p.y, panel.sign * 0.023)
    preview.scale.set(p.width, p.width / 1.35, 1)
  })
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) clear()
  })
  window.addEventListener('dragend', clear)
  window.addEventListener('drop', (e) => {
    e.preventDefault()
    clear()
    if (!e.dataTransfer) return
    if (!active()) return notify('请先开启编辑模式')
    const target = pick.board(e.clientX, e.clientY)
    if (!target) return notify('请将照片或视频拖到展板上')
    accept(Array.from(e.dataTransfer.files), target)
  })
  return () => preview.parent !== null
}
