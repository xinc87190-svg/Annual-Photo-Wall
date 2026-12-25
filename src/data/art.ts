// 手绘风景底片。所有坐标都基于高度 500，种子只与月份和帧号有关。
type Ink = string | CanvasGradient | CanvasPattern
type Sky = [string, string, string, string]
const day: Sky = ['#4789af', '#b4d9d7', '#fff0ca', '#fff5d9']
const mist: Sky = ['#739da7', '#e8e4d0', '#f4c195', '#fff1d3']
const rose: Sky = ['#666e96', '#eba18f', '#ffdb8b', '#ffdbbe']
const dusk: Sky = ['#3a4c69', '#b86f6c', '#ff904a', '#ffb17e']
const night: Sky = ['#132c46', '#286280', '#eba083', '#edc1ac']
const blue: Sky = ['#006592', '#63bed0', '#ebf5ea', '#fff9dc']
const tau = Math.PI * 2

function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

// 底片颗粒复用一张透明小图，避免逐像素反复访问画布。
let grain: HTMLCanvasElement | undefined
function filmGrain(): HTMLCanvasElement {
  if (grain) return grain
  const noise = random(887)
  grain = document.createElement('canvas')
  grain.width = grain.height = 320
  const ctx = grain.getContext('2d')!
  const image = ctx.createImageData(320, 320)
  for (let i = 0; i < image.data.length; i += 4) {
    const value = noise() < 0.5 ? 255 : 0
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value
    image.data[i + 3] = 21 * noise() ** 1.7
  }
  ctx.putImageData(image, 0, 0)
  return grain
}

class Landscape {
  private readonly canvas = document.createElement('canvas')
  private readonly c = this.canvas.getContext('2d', { alpha: false })!
  private readonly rand: () => number
  private readonly w: number
  private readonly month: number
  private readonly mode: number
  private sun = 0

  constructor(width: number, height: number, month: number, seed: number, ratio = width / height) {
    this.month = month
    this.rand = random(99871 * seed)
    this.mode = (month + Math.floor(this.rand() * 3)) % 3
    this.canvas.width = width
    this.canvas.height = height
    // 固定设计比例，缩略图与浮层的像素取整不会改变随机序列和构图。
    this.w = 500 * ratio
    this.c.scale(width / this.w, height / 500)
    this.c.lineJoin = this.c.lineCap = 'round'
  }

  private range(min: number, max: number) {
    return min + this.rand() * (max - min)
  }

  private gradient(y: number, bottom: number, ...inks: string[]) {
    const g = this.c.createLinearGradient(0, y, 0, bottom)
    inks.forEach((color, i) => g.addColorStop(i / (inks.length - 1), color))
    return g
  }

  private box(color: Ink, x: number, y: number, w: number, h: number) {
    this.c.fillStyle = color
    this.c.fillRect(x, y, w, h)
  }

  private disc(color: Ink, x: number, y: number, r: number, ry = r, rotation = 0) {
    const c = this.c
    c.beginPath()
    c.ellipse(x, y, r, ry, rotation, 0, tau)
    c.fillStyle = color
    c.fill()
  }

  private line(color: Ink, thickness: number, x: number, y: number, X: number, Y: number) {
    const c = this.c
    c.strokeStyle = color
    c.lineWidth = thickness
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(X, Y)
    c.stroke()
  }

  private shape(color: Ink, ...points: number[]) {
    const c = this.c
    c.fillStyle = color
    c.beginPath()
    for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1])
    c.fill()
  }

  private halo(x: number, y: number, r: number, color: string) {
    const g = this.c.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, color.slice(0, 7) + '00')
    this.box(g, x - r, y - r, 2 * r, 2 * r)
  }

  private sky(palette: Sky, horizon: number, sunY: number, cloudCount = 9) {
    const [top, middle, base, cloud] = palette
    this.sun = this.range(0.22, this.w > 1000 ? 0.65 : 0.77) * this.w
    this.box(this.gradient(0, horizon, top, middle, base), 0, 0, this.w, 500)
    if (palette === night) {
      for (let i = 0; i < 120; i++)
        this.disc('#fff6d890', this.rand() * this.w, this.rand() * 180, this.range(0.3, 1.15))
    }
    this.halo(this.sun, sunY, this.w * 0.57, palette === night ? '#ffdfb643' : '#ffe7a4b3')
    if (sunY > 0) {
      const radius = this.range(16, 32)
      this.halo(this.sun, sunY, radius * 2.6, '#fff6de66')
      this.disc('#fff8dc', this.sun, sunY, radius)
    }
    for (let i = 0; i < cloudCount; i++) {
      const y = this.range(12, horizon * 0.78)
      const x = this.range(-0.05, 1.05) * this.w
      const r = (1 - (0.55 * y) / horizon) * this.range(48, 170)
      const thick = this.range(0.07, 0.34) * r
      const c = this.c
      c.beginPath()
      for (let j = 0; j < 24; j++) {
        const p = this.range(-1, 1)
        const h = thick * (1 - p * p) * this.range(0.08, 0.59) + 0.3
        const cx = x + p * r
        c.moveTo(cx + r * 0.17, y - h)
        c.ellipse(cx, y - h, r * 0.17, h, 0, 0, tau)
      }
      c.fillStyle = this.gradient(y - thick, y + 2, cloud + 'bd', cloud + '47')
      c.fill()
      for (let j = 0; j < 5; j++)
        this.disc(
          cloud + '61',
          this.range(x - r, x + r),
          y + this.range(-6, 6),
          this.range(2, r * 0.43),
          this.range(0.4, 1.7),
        )
    }
  }

  // 在相邻控制点之间逐级增加细节，生成连续的山脊和海岸线。
  private contour(step: number, roughness: number, at: (x: number) => number) {
    const points: number[] = []
    const subdivide = (x: number, a: number, b: number, span: number, noise: number) => {
      if (span < 3) {
        points.push(x, a)
        return
      }
      const mid = (a + b) / 2 + this.range(-noise, noise)
      subdivide(x, a, mid, span / 2, noise * 0.59)
      subdivide(x + span / 2, mid, b, span / 2, noise * 0.59)
    }
    let a = at(0)
    for (let x = 0; x <= this.w; x += step) {
      const b = at(x + step)
      subdivide(x, a, b, step, roughness)
      a = b
    }
    return points
  }

  private hills(y: number, height: number, colors: string[]) {
    colors.forEach((color, i) => {
      const base = y - (colors.length - i - 1) * height * 0.32
      const ridge = this.contour(73, 8, () => this.range(base - height, base))
      this.shape(
        this.gradient(base - height, base + 8, color, color + '88'),
        -2,
        505,
        ...ridge,
        this.w + 1,
        505,
      )
    })
  }

  private pines(x: number, y: number, height: number, color: Ink) {
    const tip = y - height
    this.box(color, x - 0.01 * height, tip + height * 0.7, 0.02 * height, 0.3 * height)
    const sides: number[] = []
    for (const sign of [-1, 1]) {
      const branch: number[] = []
      for (let i = 1; i <= 16; i++) {
        const size = (i * height) / 17
        const spread = sign * this.range(0.12, 0.23) * Math.sqrt(size * height)
        branch.push(
          x + spread * 0.35,
          tip + size * 0.84,
          x + spread,
          tip + size,
          x + spread * 0.62,
          tip + size * 0.98,
        )
      }
      if (sign === 1)
        for (let i = branch.length - 2; i >= 0; i -= 2) sides.push(branch[i], branch[i + 1])
      else sides.push(...branch)
    }
    this.shape(color, x, tip, ...sides)
  }

  private tree(x: number, y: number, h: number, color: string, lit: string) {
    const trunk = '#413531'
    const lean = this.range(-0.12, 0.12) * h
    this.disc('#183a2d36', x - h * 0.23, y + 1, h * 0.34, h * 0.019)
    this.shape(trunk, x - h * 0.034, y, x + lean, y - h * 0.74, x + h * 0.032, y)
    for (let i = 0; i < 7; i++) {
      const px = x + h * this.range(-0.28, 0.28) + lean
      const py = y - h * this.range(0.54, 0.9)
      this.line(trunk, h * 0.012, x + 0.35 * lean, y - 0.26 * h, px, py)
      this.disc(color, px, py, 0.16 * h)
      for (let j = 0; j < 12; j++) {
        const a = this.rand() * tau
        const cx = px + 0.14 * h * Math.cos(a),
          cy = py + 0.14 * h * Math.sin(a)
        const r = this.range(0.01, 0.097) * h
        this.disc(this.rand() < 0.84 ? color : lit, cx, cy, r)
        if (h > 200) {
          for (let k = 0; k < 34; k++) {
            const b = this.rand() * tau
            const d = r * this.range(0.57, 1.52)
            const ink = Math.sin(b) < -0.5 ? lit + 'cc' : '#22452337'
            this.disc(
              ink,
              cx + Math.cos(b) * d,
              cy + Math.sin(b) * d,
              this.range(0.6, 4.4),
              this.range(0.5, 2),
              a,
            )
          }
        }
      }
    }
  }

  private water(y: number, fade: string, deep: string) {
    this.box(this.gradient(y, 500, fade, deep), 0, y, this.w, 500 - y)
    for (let i = 0; i < 440; i++) {
      const k = this.rand()
      const x = this.rand() * this.w
      const reflection = Math.abs(x - this.sun) < this.range(0.01, 0.16) * this.w * (0.6 + k)
      const color = reflection ? '#fff4c5a7' : i % 2 ? '#f6f7db40' : '#102c4438'
      this.disc(
        color,
        x,
        y + (500 - y) * k,
        this.range(2, 15) * (0.6 + k),
        this.range(0.2, 1.2) * (0.5 + k),
      )
    }
  }

  private sail(x: number, y: number, h: number) {
    const c = this.c
    c.save()
    c.translate(x, y)
    c.scale(h / 100, h / 100)
    this.disc('#16364053', 0, 4, 54, 3)
    this.line('#564639', 1.4, 0, 0, 0, -100)
    this.shape('#fff8dd', -2, -97, -5, -15, -41, -12, -34, -45)
    this.shape('#e29558', 4, -78, 30, -17, 3, -14)
    this.shape('#49382e', -46, -8, 37, -7, 27, 1, -36, 2)
    for (let i = 0; i < 11; i++)
      this.disc('#fff5d47e', this.range(-12, 6), 8 + i * 5, this.range(3, 22), 1.5)
    c.restore()
  }

  private birds(y: number) {
    const center = this.w * this.range(0.25, 0.76)
    const n = this.range(3, 10)
    for (let i = 0; i < n; i++) {
      const x = center + this.range(-85, 85)
      const py = y + this.range(-23, 26)
      const r = this.range(2, 8)
      this.shape(
        '#24333ed9',
        x - r,
        py - r * 0.55,
        x - r * 0.34,
        py - r * 0.54,
        x,
        py - r * 0.14,
        x + r * 0.45,
        py - r * 0.38,
        x + r,
        py - r * 0.28,
        x,
        py + r * 0.15,
      )
    }
  }

  private grass(y: number, dark: string, light: string, flower: string) {
    for (let i = 0; i < 340; i++) {
      const x = this.rand() * this.w
      const py = this.range(y, 512)
      const h = this.range(0.12, 0.65) * (py - y + 12)
      const dx = this.range(-0.24, 0.31) * h
      this.shape(i % 3 ? dark : light, x, py, x + dx, py - h, x + h * 0.085, py)
      if (i % 4 === 1) this.disc(flower, x + dx, py - h, h * 0.115 + 0.8, h * 0.075 + 0.6, dx * 0.05)
    }
  }

  private lake(panorama = false) {
    const y = panorama ? 265 : this.range(238, 322)
    const palette = panorama ? day : [day, mist, rose][this.mode]
    this.sky(palette, y, panorama ? 112 : this.range(53, 219), panorama ? 19 : 7)
    this.hills(y - 10, 100, ['#c6bba6', '#8c9e9e', '#607f84'])
    this.water(y, palette[2], '#337b82')
    for (const sign of [-1, 1]) {
      const end = this.w * this.range(0.19, 0.38)
      const start = sign === 1 ? 0 : this.w
      this.shape('#42676a', start, y + 13, start, y - 47, start + sign * end, y + 10)
      for (let j = 0; j < 52; j++) {
        const d = this.rand()
        const h = (1 - d) * this.range(47, 82)
        this.pines(start + sign * d * end, y + 11, h, '#42676a')
      }
      this.disc('#365d5c61', start, y + 15, end, 5)
    }
    this.sail(this.w * this.range(0.31, 0.69), y + 54, panorama ? 42 : this.range(35, 76))
    this.sail(0.78 * this.w, y + 32, 24)
    this.birds(105)
    this.shape(
      this.gradient(390, 500, '#a6a65d', '#526946'),
      0,
      510,
      ...this.contour(88, 6, () => this.range(388, 438)),
      this.w,
      510,
    )
    this.grass(431, '#374e39bb', '#dacc6cce', '#fff5bd')
    if (panorama) {
      for (let i = 0; i < 13; i++) {
        const x = this.range(-0.04, 0.18)
        this.tree(
          (i % 2 ? x : 1 - x) * this.w,
          421,
          this.range(205, 380),
          ['#708854', '#a6a64d', '#788f53'][i % 3],
          '#c3c35d',
        )
      }
      this.grass(425, '#405537bd', '#e3b55fbe', '#ffefd9')
      this.halo(this.sun, 124, 450, '#fff6d79c')
    } else {
      for (let i = 0; i < 6; i++)
        this.pines(this.w * this.range(-0.04, 0.23), 498, this.range(100, 335), '#203d3b')
    }
  }

  private peaks() {
    const p = [mist, blue, rose][this.mode]
    const high = this.range(85, 167)
    this.sky(p, 328, this.range(38, 149))
    this.hills(310, 135, ['#9198a0', '#778891'])
    const x = this.range(0.28, 0.71) * this.w
    const ridge = this.contour(60, 11, (u) => high + Math.abs(x - u) * 0.75 + this.range(-14, 16))
    this.shape(this.gradient(high, 409, '#405975', '#bec2b4'), 0, 520, ...ridge, this.w, 520)
    const c = this.c
    c.save()
    c.clip()
    for (let i = 0; i < ridge.length; i += 2) {
      const px = ridge[i],
        y = ridge[i + 1]
      const l = this.range(14, 126)
      const k = px < x ? -1 : 1
      this.shape(
        px < x ? '#fbf4eb69' : '#c5d6db55',
        px - 15,
        y - 7,
        px + 8,
        y - 7,
        px + k * l * 0.72,
        y + l,
      )
    }
    this.shape(
      '#fff4e7',
      0,
      0,
      ...this.contour(25, 15, (u) => high + 64 + Math.abs(x - u) * 0.5),
      this.w,
      0,
    )
    c.restore()
    this.hills(440, 99, ['#67848a', '#325a60'])
    for (let i = 0; i < 51; i++) {
      const px = this.rand() * this.w
      this.pines(
        px,
        526,
        this.range(98, 158) + (px / this.w) ** 3 * this.range(44, 297),
        i < 29 ? '#355359' : '#173638',
      )
    }
    this.birds(82)
  }

  private meadow() {
    const spring = this.month < 6 && this.month > 1
    const snow = this.month === 1 || this.month === 12
    this.sky(this.mode ? day : mist, 270, this.range(48, 158))
    this.hills(282, 62, ['#9fa9a1', '#738c84', '#637866'])
    const x = this.w * this.range(0.3, 0.69)
    this.box(
      this.gradient(
        255,
        500,
        snow ? '#fff5e3' : spring ? '#b0c76e' : '#dfbc5a',
        snow ? '#abc2c8' : spring ? '#586f33' : '#ae6031',
      ),
      0,
      265,
      this.w,
      248,
    )
    for (let i = 0; i < 40; i++)
      this.disc(
        '#fff1a928',
        this.rand() * this.w,
        this.range(278, 478),
        this.range(10, 170),
        this.range(1, 7),
        this.range(-0.12, 0.09),
      )
    for (let i = 0; i < 16; i++) {
      const px = this.w * this.rand(),
        y = this.range(262, 272)
      const h = this.range(20, 88)
      this.box('#544c2d', px - 1.3, y - h, 2.6, h)
      this.disc('#334934', px, y - h * 0.62, h * 0.111, h * 0.59)
      this.disc('#636d37', px - h * 0.04, y - h * 0.68, h * 0.06, h * 0.46)
      this.disc('#4e492860', px + h / 3, y, h * 0.45, 2)
    }
    this.tree(x + 59, 288, 84, '#495a33', '#888838')
    this.box('#fff0c9', x - 66, 236, 110, 53)
    this.box('#c8ab85', x + 4, 236, 40, 53)
    this.shape('#fff0c9', x - 69, 239, x - 29, 205, x + 8, 239)
    this.box('#954c32', x + 14, 195, 8, 26)
    this.shape('#ac4a2c', x - 32, 204, x + 15, 204, x + 54, 241, x + 3, 241)
    this.line('#7e382c', 4, x - 73, 240, x - 32, 205)
    this.box('#673d2f', x - 39, 257, 15, 32)
    for (const dx of [-58, -17, 13, 29]) this.box('#354941', x + dx, 252, 9, 15)
    this.disc('#4e5446', x - 32, 231, 5)
    const c = this.c
    c.beginPath()
    c.moveTo(x - 35, 286)
    c.bezierCurveTo(x - 170, 355, x + 198, 317, x - 113, 510)
    c.lineTo(x + 37, 510)
    c.bezierCurveTo(x + 213, 329, x - 136, 348, x - 23, 286)
    c.fillStyle = snow ? '#ded6bf' : '#edcd86'
    c.fill()
    if (!snow) this.grass(324, '#424c25a6', '#fde882b0', spring ? '#fffcee' : '#cf3421')
    else {
      for (let i = 0; i < 8; i++)
        this.pines(
          this.range(0.78, 1.08) * this.w,
          this.range(330, 500),
          this.range(145, 317),
          '#254545',
        )
      this.line('#fff7df', 5, x - 73, 239, x - 32, 203)
      this.line('#fff7df', 5, x + 15, 203, x - 32, 203)
      this.snow()
    }
    this.birds(124)
  }

  private snow() {
    for (let i = 0; i < 317; i++) {
      this.disc('#fefbeecd', this.rand() * this.w, this.rand() * 500, this.range(0.33, 2.23))
    }
  }

  private coast() {
    const palette = [blue, day, rose][this.mode]
    const horizon = this.range(222, 310)
    this.sky(palette, horizon, this.range(71, 199))
    this.hills(horizon + 15, 40, ['#72929c'])
    this.water(horizon, palette[1], this.mode === 2 ? '#526485' : '#04788d')
    this.sail(0.69 * this.w, horizon + 27, 30)
    const x = this.w * this.range(0.21, 0.37)
    this.shape(
      '#413e38',
      0,
      560,
      ...this.contour(25, 8, (u) => Math.max(0, u - x - 37) * 0.91 + horizon - 32 + this.range(-3, 6)),
      this.w,
      560,
    )
    for (let i = 0; i < 32; i++) {
      const u = this.range(0, x + 27)
      const y = horizon - 11 + this.range(0, 78)
      this.shape(i % 2 ? '#594d44' : '#302f31', u, y, u + 18, y + 4, u + 68, y + this.range(44, 100))
    }
    this.shape(
      '#7e863f',
      0,
      horizon + 21,
      0,
      horizon - 48,
      x + 47,
      horizon - 24,
      x + 60,
      horizon - 11,
      x - 27,
      horizon - 15,
    )
    const c = this.c
    c.save()
    c.translate(x, horizon - 28)
    const scale = this.range(0.82, Math.min(1.24, (horizon - 35) / 167))
    c.scale(scale, scale)
    for (let i = 0; i < 5; i++) {
      const y = -i * 23
      const r = 24 - i * 2
      this.shape(i % 2 ? '#c43d23' : '#fff9e7', -r, y, r, y, r - 2, y - 24, 2 - r, y - 24)
      this.box('#374147', -7, y - 16, 5, 10)
    }
    this.shape('#2a37483f', -24, 0, 4, 0, 1, -115, -14, -115)
    this.box('#253336', -21, -121, 42, 6)
    this.box('#413e38', -13, -141, 26, 20)
    this.box('#ffe695', -9, -139, 18, 14)
    this.line('#293231', 2, 0, -122, 0, -167)
    this.shape('#a02f20', -21, -140, 0, -155, 21, -140)
    c.restore()
    this.birds(111)
    this.shape('#384d37', 0, 350, this.w, 484, this.w, 510, 0, 510)
    this.grass(421, '#2a4c31', '#9aac5e', '#ffe0ac')
  }

  private beach() {
    const sunset = this.month >= 9
    this.sky(sunset ? rose : blue, 147, sunset ? 91 : -48, 5)
    this.water(140, sunset ? '#bc7152' : '#216c8b', sunset ? '#4a7a98' : '#62d0be')
    for (const cy of [182, 207, 225]) {
      const x = this.w * this.range(0.12, 0.91)
      this.sail(x, cy, this.range(15, 57))
    }
    for (let i = 0; i < 4; i++) {
      const edge = this.contour(
        76,
        4,
        (x) => 232 + 37 * i + (x / this.w) * i * 23 + 9 * Math.sin(x / 39 + i),
      )
      const wash = [
        sunset ? '#67466783' : '#20abae92',
        sunset ? '#ea98758b' : '#7cddc1b8',
        '#ddbc8e',
        '#f5d6a0',
      ][i]
      this.shape(wash, 0, 506, ...edge, this.w, 506)
      if (i < 3) {
        for (let j = 0; j < edge.length; j += 2) {
          const x = edge[j],
            y = edge[j + 1]
          this.disc('#fffee7bc', x, y, this.range(3, 13), this.range(0.3, 3))
          this.disc('#fffee74d', x, y - this.range(3, 14), this.range(1, 6), this.range(0.3, 2.1))
        }
      }
    }
    for (let i = 0; i < 215; i++) {
      this.disc(
        '#633a2d40',
        this.rand() * this.w,
        this.range(399, 505),
        this.range(0.3, 2.1),
        this.range(0.3, 1.21),
      )
    }
    for (let j = 0; j < (sunset ? 1 : 2); j++) {
      const x = this.w * 0.23 + j * 96,
        y = 401 + j * 27
      this.disc('#805d4257', x + 17, y + 58, 39, 10)
      this.line('#5f4e37', 3, x + 12, y + 58, x, y - 23)
      for (let i = 0; i < 8; i++) {
        const a = (tau * i) / 8,
          b = a + tau / 8
        this.shape(
          i % 2 === 0 ? '#ea4c2d' : '#fff5cb',
          x,
          y - 25,
          x + 42 * Math.cos(a),
          y + 11 * Math.sin(a),
          x + 42 * Math.cos(b),
          y + 11 * Math.sin(b),
        )
      }
    }
  }

  private buildings(y: number, h: number, color: string, lit: boolean) {
    for (let x = -5; x < this.w; ) {
      const w = this.range(11, 47),
        height = h * this.range(0.22, 1)
      const top = y - height
      this.box(color, x, top, w + 2, height + 1)
      if (this.rand() < 0.5) this.box(color, x + w * 0.15, top - 7, w * 0.6, 8)
      if (this.rand() < 0.45) this.box(color, x + w * 0.41, top - 21, 1.6, 25)
      if (lit) {
        for (let j = top + 6; j < y - 4; j += 8) {
          for (let k = x + 3; k < x + w - 3; k += 6) {
            if (this.rand() < 0.36) this.box(this.rand() < 0.23 ? '#fbb674' : '#ffd49062', k, j, 3, 3)
          }
        }
      }
      x += w
    }
  }

  private city() {
    this.sky(this.mode === 1 ? dusk : night, 322, this.range(67, 150), 4)
    this.buildings(320, 145, '#635467', false)
    this.buildings(338, 171, '#323951', true)
    const x = this.w * this.range(0.24, 0.8)
    this.shape('#1f2b42', x - 25, 360, x - 13, 119, x + 8, 93, x + 26, 360)
    this.shape('#485269', x - 25, 356, x - 13, 119, x, 108, x, 356)
    for (let j = 130; j < 290; j += 7) this.line('#f5d18692', 1.4, x - 12, j, x - 3, j)
    this.line('#162941', 2, x + 7, 97, x + 7, 65)
    this.disc('#ff7353', x + 7, 65, 1.7)
    this.buildings(359, 92, '#172940', true)
    this.water(358, '#475677', '#162840')
    for (let i = 0; i < 21; i++) {
      const u = this.rand() * this.w
      this.disc('#fff3b5', u, 356, 2)
      this.halo(u, 356, 14, '#ff8f47c0')
      for (let j = 0; j < 25; j++)
        this.disc(
          i % 2 ? '#ffbd7396' : '#ff776651',
          u + this.range(-7, 7),
          364 + j ** 1.43,
          this.range(1, 7),
          this.range(0.3, 1.7),
        )
    }
  }

  private wires() {
    this.sky(this.mode === 2 ? rose : dusk, 314, this.range(166, 244))
    this.hills(381, 105, ['#937171', '#584c5d'])
    this.buildings(417, 114, '#493b4b', true)
    this.buildings(502, 118, '#24293a', true)
    const c = this.c,
      ink = '#232432'
    let prevX = -180,
      prevY = 5
    for (let i = 0; i < 6; i++) {
      const px = i === 5 ? this.w + 340 : this.w * (0.18 + 0.54 * (1 - 0.58 ** i))
      const py = 343 - 274 * 0.59 ** i
      const r = 39 * 0.61 ** i
      this.line(ink, r * 0.29, px, py - r, px - 8, 498)
      for (const dy of [0, 0.52, 1.65]) {
        this.line(ink, r * 0.115, px - r, py + r * dy, px + r, py + r * dy)
        for (const k of [-0.84, -0.3, 0.46, 0.88]) {
          const u = px + r * k,
            v = py + r * (dy - 0.18)
          this.line(ink, r * 0.094, u, v, u, v + r * 0.15)
          const x = prevX + k * r * 1.63,
            y = prevY + (dy - 0.18) * r * 1.63
          c.beginPath()
          c.moveTo(x, y)
          c.quadraticCurveTo((x + u) / 2, (y + v) / 2 + this.range(1.13, 3.6) * r, u, v)
          c.strokeStyle = ink
          c.lineWidth = 0.5 + r * 0.024
          c.stroke()
        }
      }
      this.box(ink, px - 0.6 * r, py + 2 * r, 0.52 * r, r * 0.8)
      prevX = px
      prevY = py
    }
    this.birds(114)
  }

  private temple() {
    const autumn = this.month > 7
    const leaf = autumn ? '#a62e1b' : '#dd8992',
      lit = autumn ? '#ef7032' : '#ffe0cf'
    const x = this.w * this.range(0.51, 0.68)
    this.sky(autumn ? mist : day, 344, 108)
    this.hills(387, 137, ['#a2a193', '#8d9895', '#557876'])
    this.line('#383534', 3.2, x, 93, x, 188)
    for (let i = 0; i < 7; i++) this.disc('#383534', x, 116 + i * 6, i * 0.67 + 2, 2)
    for (let i = 0; i < 5; i++) {
      const y = 184 + 43 * i
      const w = 54 + 10 * i
      this.box('#963d2b', x - w * 0.54, y, w * 1.08, 53)
      this.box('#271f20', x - w * 0.54, y, w * 1.08, 17)
      for (let j = -2; j < 3; j++) this.box('#f3b981', x + w * (j * 0.18 - 0.065), y + 19, w * 0.13, 16)
      this.shape(
        '#263438',
        x - w,
        y - 14,
        x - 0.65 * w,
        y - 17,
        x,
        y - 32,
        x + 0.65 * w,
        y - 17,
        x + w,
        y - 14,
        x + w * 0.8,
        y + 4,
        x,
        y + 13,
        x - w * 0.8,
        y + 4,
      )
      this.line('#d37243', 3, x - w * 0.67, y + 35, x + w * 0.67, y + 35)
    }
    this.box('#344c3e', 0, 386, this.w, 120)
    for (let i = 0; i < 18; i++)
      this.tree(
        this.rand() * this.w,
        this.range(406, 535),
        this.range(74, 158),
        i % 3 ? leaf : '#385341',
        lit,
      )
    this.shape('#412d29', 0, 230, 0, 191, this.w * 0.51, 34)
    for (let i = 0; i < 18; i++) {
      const u = this.w * this.range(0, 0.51)
      const v = 205 - (335 * u) / this.w
      const dx = this.range(-26, 94)
      const dy = this.range(-100, 18)
      this.line('#412d29', 3.1, u, v, u + dx, v + dy)
      for (let j = 0; j < 32; j++) {
        const r = this.range(2, 11)
        this.disc(j % 5 ? leaf : lit, u + dx + this.range(-36, 36), v + dy + this.range(-20, 19), r)
      }
    }
    for (let i = 0; i < 87; i++)
      this.disc(
        lit,
        this.rand() * this.w,
        this.rand() * 500,
        this.range(1, 7),
        this.range(0.5, 3),
        this.rand() * tau,
      )
  }

  private flowers() {
    const [petal, edge, middle, shade] =
      this.month <= 4
        ? ['#fff6e6', '#efe3ca', '#f69d22', '#feb21d']
        : this.month < 9
          ? ['#ffbf1b', '#f89d1f', '#82441e', '#482814']
          : ['#e45236', '#ca4024', '#8c2822', '#52201f']
    this.sky(this.mode === 1 ? mist : blue, 285, this.range(67, 167))
    this.hills(330, 72, ['#91a493', '#697e5f'])
    this.box(this.gradient(298, 500, '#9d9239', '#314126'), 0, 298, this.w, 207)
    for (let i = 0; i < 280; i++) {
      const y = this.range(270, 472),
        r = (y - 230) * this.range(0.038, 0.081)
      const x = this.rand() * this.w
      this.disc(i % 3 ? petal : edge, x, y, r, r * 0.87)
      this.disc(middle, x, y, r * 0.51)
    }
    for (let i = 0; i < 5; i++) {
      const x = this.range(i / 5, (i + 1) / 5) * this.w
      const y = i === 3 ? 143 : this.range(206, 355)
      const r = i === 3 ? 54 : this.range(22, 50)
      this.line('#405429', 12, x, y, x - 31, 512)
      for (let j = 0; j < 4; j++) {
        const k = j % 2 ? -1 : 1
        this.disc(j % 2 ? '#39502b' : '#5c702e', x - 24 + k * 36, y + 89 + 32 * j, 59, 21, -k * 0.57)
      }
      for (let j = 0; j < 35; j++) {
        const a = (tau * j) / 35
        this.disc(
          j % 3 ? petal : edge,
          x + Math.cos(a) * r,
          y + Math.sin(a) * r,
          r * this.range(0.58, 0.81),
          r * 0.157,
          a + 0.13,
        )
      }
      this.disc(middle, x, y, r * 0.76)
      this.disc(shade, x, y, r * 0.58)
      for (let j = 0; j < 123; j++) {
        const a = this.rand() * tau,
          d = this.range(0.3, 0.76) * r
        this.disc('#e496253f', x + Math.cos(a) * d, y + Math.sin(a) * d, 1.4)
      }
    }
    this.birds(85)
  }

  private forest() {
    const fall = this.month > 8
    const snow = this.month < 3 || this.month === 12
    this.box(
      this.gradient(
        0,
        500,
        snow ? '#a0bbc9' : fall ? '#bb5a23' : '#507254',
        '#fff5ba',
        snow ? '#afbcca' : '#4b582f',
      ),
      0,
      0,
      this.w,
      500,
    )
    const x = this.range(0.32, 0.68) * this.w
    this.halo(x, 245, 254, '#ffebb095')
    for (let i = 1; i <= 5; i++) {
      const color = ['#b2a269', '#938454', '#67603e', '#3d4230', '#282f2a'][i - 1]
      for (let j = 0; j < 23; j++) {
        const px = this.rand() * this.w
        if (Math.abs(px - x) < i * 31) continue
        const y = this.range(277, 304) + i * i * 7
        const u = px + this.range(-42, 42),
          width = this.range(0.6, 2.1) * i * i
        this.shape(
          color,
          px - 0.57 * width,
          y,
          u - 0.25 * width,
          -4,
          u + 0.25 * width,
          -4,
          px + 0.57 * width,
          y,
        )
        for (let k = 0; k < 3; k++) {
          const a = this.range(52, 226)
          const b = px + this.range(-84, 84)
          const e = this.range(40, 132)
          this.line(color, width * 0.13, u + ((px - u) * a) / y, a, b, a - e)
          for (let n = 0; n < 12; n++) {
            const ink = snow
              ? ['#c9e2e8ac', '#f8f8e598', '#87a3b09a']
              : fall
                ? ['#d25726c7', '#e98129be', '#b33116bb']
                : ['#75923abb', '#596e33b7', '#465e39ce']
            this.disc(
              ink[n % 3],
              b + this.range(-37, 37),
              a - e + this.range(-21, 21),
              this.range(3, 23),
              this.range(2, 11),
            )
          }
        }
        this.shape('#16202c57', px - width, y, px + width, y, px + (px - x) * 0.88, y + 72)
      }
    }
    const c = this.c
    c.fillStyle = this.gradient(294, 500, snow ? '#faf2e0' : '#f6ce80', snow ? '#c9d4dc' : '#9a653c')
    c.beginPath()
    c.moveTo(x, 295)
    c.bezierCurveTo(x - 77, 355, x + 26, 380, x - 136, 504)
    c.lineTo(x + 102, 504)
    c.bezierCurveTo(x + 146, 408, x - 32, 358, x, 295)
    c.fill()
    this.halo(x, 244, 207, '#fff3c5eb')
    if (snow) {
      this.snow()
      return
    }
    for (let i = 0; i < 301; i++) {
      const y = this.range(330, 510),
        px = this.rand() * this.w
      this.disc(i % 3 ? '#f7cf705c' : '#31231856', px, y, this.range(1, 9), 1.8, this.range(-0.4, 0.4))
    }
  }

  private balloons() {
    this.sky([day, mist, rose][this.mode], 374, this.range(51, 251), 13)
    this.hills(505, 126, ['#c69877', '#bf7759', '#955952', '#683d36'])
    for (let i = 0; i < 8; i++) {
      const x = this.w * (i === 7 ? 0.37 : this.range(0.04, 0.93))
      const y = i === 7 ? 135 : this.range(185, 362)
      const r = i === 7 ? 74 : this.range(8, 37)
      const color = ['#ca4723', '#27797e', '#e98d27'][i % 3]
      this.box('#614133', x - r * 0.115, y + 1.47 * r, r * 0.23, r * 0.21)
      this.shape(
        color,
        x - r * 0.91,
        y + r * 0.39,
        x - r * 0.15,
        y + r * 1.36,
        x + r * 0.15,
        y + r * 1.36,
        x + r * 0.91,
        y + r * 0.39,
      )
      for (let k = 0; k < 4; k++) {
        this.disc(k % 2 === 0 ? color : '#fce5ae', x, y, r * (1 - 0.28 * k), r)
      }
      this.line('#724b34', r * 0.02, x - 0.14 * r, y + 1.24 * r, x - 0.08 * r, y + 1.6 * r)
      this.line('#724b34', r * 0.02, x + 0.14 * r, y + 1.24 * r, x + 0.08 * r, y + 1.6 * r)
    }
  }

  private bridge() {
    this.sky([rose, night, dusk][this.mode], 293, this.range(71, 243), 7)
    this.hills(319, 69, ['#666078', '#474b62'])
    this.water(311, '#b88c85', '#304566')
    const ink = '#402c33',
      span = this.w * 0.56
    for (let i = -1; i < 2; i++) {
      const x = this.w * 0.22 + i * span
      const cable = (t: number) => 123 + 101 * (1 - (2 * t - 1) ** 2)
      for (let j = 0; j < 26; j++) {
        const t = j / 26
        const u = x + span * t,
          y = cable(t)
        this.line(ink, 1, u, y, u, 237)
        this.line(ink, 2.8, u, y, u + span / 26, cable(t + 1 / 26))
      }
      for (const dx of [-9, 9]) {
        this.box(ink, x + dx - 5, 109, 10, 232)
        for (let j = 0; j < 30; j++)
          this.disc('#201e3364', x + dx + this.range(-7, 7), 342 + 5 * j, this.range(4, 12), 2)
      }
      for (let j = 0; j < 6; j++) this.box(ink, x - 9, 130 + 35 * j, 18, 7)
      this.box('#342836', x - 19, 315, 38, 25)
      this.disc('#ff613f', x, 108, 2.6)
    }
    this.box(ink, 0, 237, this.w, 11)
    for (let i = 0; i < this.w; i += 13) {
      this.disc('#ffe9b4', i, 236, 1.6)
      this.halo(i, 236, 6, '#ffd37b84')
    }
    this.birds(73)
    this.sail(this.w * 0.45, 425, 64)
  }

  render(index: number) {
    const c = this.c
    if (!index) {
      this.lake(true)
    } else {
      const subjects = [
        this.peaks,
        this.wires,
        this.meadow,
        this.lake,
        this.city,
        this.coast,
        this.temple,
        this.beach,
        this.flowers,
        this.bridge,
        this.balloons,
        this.forest,
      ]
      c.save()
      if (this.rand() < 0.5) {
        c.translate(this.w, 0)
        c.scale(-1, 1)
      }
      const frame = (index - 1 + (this.month - 1) * 5) % subjects.length
      subjects[frame].call(this)
      c.restore()
      const r = Math.hypot(this.w, 500) / 2
      const vignette = c.createRadialGradient(this.w / 2, 250, r * 0.44, this.w / 2, 250, r)
      vignette.addColorStop(0, '#20243100')
      vignette.addColorStop(1, '#2024314a')
      this.box(vignette, 0, 0, this.w, 500)
      const pad = (n: number) => String(n).padStart(2, '0')
      c.textAlign = 'right'
      c.font = 'bold 15px monospace'
      c.fillStyle = '#401b147a'
      const stamp = pad(this.month) + '  •  ' + pad(index)
      c.fillText(stamp, this.w - 17, 482)
      c.fillStyle = '#ffd39e'
      c.fillText(stamp, this.w - 18, 481)
    }
    c.resetTransform()
    const texture = c.createPattern(filmGrain(), 'repeat')
    if (texture) {
      c.globalAlpha = index ? 0.86 : 0.6
      this.box(texture, 0, 0, this.canvas.width, this.canvas.height)
    }
    return this.canvas
  }
}

export function artwork(month: number, index: number, edge = 768): HTMLCanvasElement {
  const seed = month * 31 + index
  const ratio = [1.5, 0.8, 1.36, 1, 1.5, 1.36, 0.8, 1.5][(month * 3 + index) % 8]
  const width = Math.round(edge * Math.min(1, ratio))
  const height = Math.round(edge / Math.max(1, ratio))
  return new Landscape(width, height, month, seed, ratio).render(index)
}

export function windowView(): HTMLCanvasElement {
  return new Landscape(1800, 766, 5, 94031).render(0)
}
