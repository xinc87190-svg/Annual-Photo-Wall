import type { Walk } from '../controls/walk'

const DEAD_ZONE = 0.16

// 触屏圆形摇杆：按住拖动控制前后左右行走，松手回中停下。
export function bindStick(walk: Walk) {
  const base = document.getElementById('stick')
  const knob = document.getElementById('stickKnob')
  if (!base || !knob) return { held: () => false, cancel: () => {} }
  let active: number | undefined
  const reset = () => {
    knob.style.transform = ''
    walk.stick(0, 0)
  }
  const apply = (clientX: number, clientY: number) => {
    const rect = base.getBoundingClientRect()
    const max = Math.max(1, rect.width / 2 - knob.offsetWidth / 2 - 3)
    let dx = clientX - (rect.left + rect.width / 2)
    let dy = clientY - (rect.top + rect.height / 2)
    const length = Math.hypot(dx, dy)
    if (length > max) {
      dx *= max / length
      dy *= max / length
    }
    knob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)'
    const magnitude = Math.hypot(dx, dy) / max
    if (magnitude < DEAD_ZONE) {
      walk.stick(0, 0)
      return
    }
    const strength = Math.min(1, (magnitude - DEAD_ZONE) / (1 - DEAD_ZONE))
    walk.stick((dx / (magnitude * max)) * strength, (-dy / (magnitude * max)) * strength)
  }
  base.addEventListener('pointerdown', (e) => {
    if (active !== undefined || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.preventDefault()
    active = e.pointerId
    base.setPointerCapture(e.pointerId)
    apply(e.clientX, e.clientY)
  })
  base.addEventListener('pointermove', (e) => {
    if (e.pointerId !== active) return
    e.preventDefault()
    apply(e.clientX, e.clientY)
  })
  const release = (e: PointerEvent) => {
    if (e.pointerId !== active) return
    active = undefined
    reset()
  }
  base.addEventListener('pointerup', release)
  base.addEventListener('pointercancel', release)
  base.addEventListener('lostpointercapture', release)
  return {
    held: () => active !== undefined,
    cancel() {
      const id = active
      if (id === undefined) return
      active = undefined
      reset()
      if (base.hasPointerCapture(id)) base.releasePointerCapture(id)
    },
  }
}
