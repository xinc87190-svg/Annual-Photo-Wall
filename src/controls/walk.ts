import { Box3, MathUtils, Matrix4, Quaternion, Ray, Vector3 } from 'three'
import type { Object3D, PerspectiveCamera } from 'three'

export interface Pose {
  position: Vector3
  quaternion: Quaternion
}

export function aim(position: Vector3, target: Vector3): Pose {
  const view = new Matrix4().lookAt(position, target, new Vector3(0, 1, 0))
  return { position: position.clone(), quaternion: new Quaternion().setFromRotationMatrix(view) }
}

const speed = 2.5
const damping = 14
const radius = 0.18
const gap = 0.001

interface Flight {
  path: Vector3[]
  from: Quaternion
  to: Quaternion
  elapsed: number
  duration: number
  onEnd?: () => void
}

// Normally a straight line. If blocked, find the shortest visible route around
// expanded AABB corners. The camera can safely stop anywhere on this route.
function route(start: Vector3, goal: Vector3, boxes: Box3[]): Vector3[] {
  const ray = new Ray()
  const hit = new Vector3()
  function clear(a: Vector3, b: Vector3) {
    const lenSq = a.distanceToSquared(b)
    if (!lenSq) return true
    ray.origin.copy(a)
    ray.direction.subVectors(b, a).normalize()
    return !boxes.some((box) => ray.intersectBox(box, hit) && hit.distanceToSquared(a) <= lenSq)
  }

  if (clear(start, goal)) return [start, goal]
  const points = [start, goal]
  for (const { min, max } of boxes) {
    for (const x of [min.x - 0.04, max.x + 0.04]) {
      for (const z of [min.z - 0.04, max.z + 0.04]) {
        const point = new Vector3(x, start.y, z)
        if (!boxes.some((box) => box.containsPoint(point))) points.push(point)
      }
    }
  }
  const cost = points.map((_, i) => (i === 0 ? 0 : Infinity))
  const previous = points.map(() => -1)
  const visited = new Set<number>()
  while (true) {
    let i = -1
    for (let j = 0; j < points.length; j++) {
      if (!visited.has(j) && cost[j] < (i < 0 ? Infinity : cost[i])) i = j
    }
    if (i === -1) return [start, start] // The target is outside the room.
    if (i === 1) {
      const path: Vector3[] = []
      for (; i >= 0; i = previous[i]) path.unshift(points[i])
      return path
    }
    visited.add(i)
    for (let j = 0; j < points.length; j++) {
      if (visited.has(j)) continue
      const length = cost[i] + points[i].distanceTo(points[j])
      if (length < cost[j] && clear(points[i], points[j])) {
        cost[j] = length
        previous[j] = i
      }
    }
  }
}

function follow(points: Vector3[], t: number, out: Vector3) {
  let distance = 0
  for (let i = 1; i < points.length; i++) distance += points[i - 1].distanceTo(points[i])
  let remaining = t * distance
  for (let i = 1; i < points.length; i++) {
    const length = points[i - 1].distanceTo(points[i])
    if (remaining < length) return out.lerpVectors(points[i - 1], points[i], remaining / length)
    remaining -= length
  }
  return out.copy(points[points.length - 1])
}

export class Walk {
  private readonly camera: PerspectiveCamera
  private readonly height: number
  private readonly boxes: Box3[]
  private readonly keys = new Set<string>()
  private readonly taps = new Set<string>()
  private readonly axis = { x: 0, y: 0 }
  private readonly velocity = new Vector3()
  private readonly desired = new Vector3()
  private readonly delta = new Vector3()
  private flight?: Flight

  constructor(camera: PerspectiveCamera, spawn: Object3D, colliders: Box3[]) {
    this.camera = camera
    camera.rotation.order = 'YXZ'
    spawn.getWorldPosition(camera.position)
    spawn.getWorldQuaternion(camera.quaternion)
    this.height = camera.position.y
    // Treat benches and plants as solid obstacles even though they're below eye level.
    this.boxes = colliders.map((box) => {
      const bounds = box.clone().expandByScalar(radius)
      bounds.min.y = -1e4
      bounds.max.y = 1e4
      return bounds
    })
  }

  snapshot(): Pose {
    return { position: this.camera.position.clone(), quaternion: this.camera.quaternion.clone() }
  }

  get flying() {
    return !!this.flight
  }

  clearKeys() {
    this.keys.clear()
    this.taps.clear()
    this.axis.x = 0
    this.axis.y = 0
    this.velocity.set(0, 0, 0)
  }

  stop() {
    this.flight = undefined
    this.clearKeys()
  }

  fly(pose: Pose, seconds: number, onEnd?: () => void) {
    this.stop()
    const goal = pose.position.clone()
    // A frame's ideal viewing point can be above a bench or behind a plant.
    // Check every candidate as a plant's outer edge may already be in a wall.
    let best = Infinity
    for (const box of this.boxes) {
      if (!box.containsPoint(pose.position)) continue
      for (const axis of ['z', 'x'] as const) {
        for (const edge of [box.min[axis] - gap, box.max[axis] + gap]) {
          const point = pose.position.clone()
          point[axis] = edge
          const distance = point.distanceToSquared(pose.position)
          if (distance < best && !this.boxes.some((b) => b.containsPoint(point))) {
            goal.copy(point)
            best = distance
          }
        }
      }
    }
    this.flight = {
      path: route(this.camera.position.clone(), goal, this.boxes),
      from: this.camera.quaternion.clone(),
      to: pose.quaternion.clone(),
      elapsed: 0,
      duration: Math.max(0.001, seconds),
      onEnd,
    }
  }

  look(dx: number, dy: number) {
    if (this.flying) this.stop()
    const angles = this.camera.rotation
    angles.set(MathUtils.clamp(angles.x - dy * 0.003, -1.48, 1.48), angles.y - dx * 0.003, 0)
  }

  key(code: string, down: boolean) {
    if (!down) {
      this.keys.delete(code)
      return
    }
    if (this.flying) this.stop()
    // A keydown/keyup pair between renders still gets one short step.
    if (!this.keys.has(code)) this.taps.add(code)
    this.keys.add(code)
  }

  // 触屏摇杆：x 向右为正，y 向前为正，长度 0–1 控制快慢。
  stick(x: number, y: number) {
    if ((x || y) && this.flying) this.stop()
    this.axis.x = x
    this.axis.y = y
  }

  private held(a: string, b: string) {
    return Number(this.keys.has(a) || this.keys.has(b) || this.taps.has(a) || this.taps.has(b))
  }

  private step(dt: number) {
    const forward = this.held('KeyW', 'ArrowUp') - this.held('KeyS', 'ArrowDown') + this.axis.y
    const right = this.held('KeyD', 'ArrowRight') - this.held('KeyA', 'ArrowLeft') + this.axis.x
    this.taps.clear()
    const { position, rotation } = this.camera
    const s = Math.sin(rotation.y),
      c = Math.cos(rotation.y)
    const strength = Math.min(1, Math.hypot(right, forward))
    this.desired.set(right * c - forward * s, 0, -forward * c - right * s)
    if (strength > 0) this.desired.normalize().multiplyScalar(speed * strength)
    // Integrate the exponentially damped velocity over this whole time step.
    const blend = 1 - Math.exp(-damping * dt)
    this.delta
      .subVectors(this.velocity, this.desired)
      .multiplyScalar(blend / damping)
      .addScaledVector(this.desired, dt)
    this.velocity.lerp(this.desired, blend)
    position.y = this.height
    for (const axis of ['x', 'z'] as const) {
      if (!this.delta[axis]) continue
      position[axis] += this.delta[axis]
      for (const box of this.boxes) {
        if (!box.containsPoint(position)) continue
        position[axis] = this.delta[axis] > 0 ? box.min[axis] - gap : box.max[axis] + gap
        this.velocity[axis] = 0
      }
    }
  }

  update(dt: number) {
    if (dt <= 0) return
    const flight = this.flight
    if (flight) {
      flight.elapsed += dt
      const t = Math.min(1, flight.elapsed / flight.duration)
      const eased = t * t * (3 - 2 * t)
      follow(flight.path, eased, this.camera.position)
      this.camera.quaternion.slerpQuaternions(flight.from, flight.to, eased)
      if (t === 1) {
        this.flight = undefined
        flight.onEnd?.()
      }
      return
    }
    if (
      !this.keys.size &&
      !this.taps.size &&
      !this.axis.x &&
      !this.axis.y &&
      this.velocity.lengthSq() < 1e-8
    )
      return
    // Short substeps prevent missed collisions and allow sliding along walls.
    let remaining = Math.min(dt, 0.25)
    while (remaining > 0) {
      const step = Math.min(remaining, 1 / 60)
      this.step(step)
      remaining -= step
    }
  }
}
