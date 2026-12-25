import './viewer.css'
import { artwork } from '../data/art'
import { two } from '../data/photos'
import type { PhotoFrame } from '../scene/photoFrame'

function icon(path: string) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    path +
    '"/></svg>'
  )
}

export const viewerMarkup = `
  <dialog id="viewer" aria-label="照片大图">
    <button class="round dark" id="close" aria-label="关闭" title="关闭 (Esc)">${icon('M5 5l14 14M5 19 19 5')}</button>
    <button class="round dark" id="prev" aria-label="上一张" title="上一张 (←)">${icon('m15 5-7 7 7 7')}</button>
    <div class="photo-spread">
      <section class="photo-page" aria-label="查看照片">
        <div id="print" autofocus tabindex="0" aria-label="双击或滚轮缩放照片，放大后拖动查看"></div>
        <div id="motionBar" hidden>
          <button type="button" id="motionToggle" aria-label="暂停动态照片">暂停</button>
          <button type="button" id="motionSound" aria-label="开启动态照片声音">开启声音</button>
        </div>
      </section>
      <section class="story-page" aria-label="照片手记">
        <div class="story-meta">
          <time id="date"></time>
          <small id="count" aria-label="本月照片序号"></small>
        </div>
        <div class="story-heading">
          <h2 contenteditable="plaintext-only" role="textbox" id="description" aria-label="照片标题" aria-multiline="false" data-placeholder="写下标题" spellcheck="false"></h2>
          <button id="editTitle" title="编辑标题" aria-label="编辑标题">${icon('M14 5l5 5M4 20l5-1 11.5-11.5q1.5-1.5 0-3l-1-1q-1.5-1.5-3 0L5 15z')}</button>
        </div>
        <label for="storyBody" class="story-label">照片背后的故事</label>
        <textarea id="storyBody" aria-label="照片正文" placeholder="写下这张照片的由来…" spellcheck="false"></textarea>
        <div class="story-footer">
          <span id="saveStatus" role="status"></span>
          <svg viewBox="0 0 78 36" aria-hidden="true" class="story-stamp" fill="none" stroke="currentColor" stroke-width="1.1">
            <circle cx="57" cy="18" r="16"/><circle cx="57" cy="18" r="13.5"/>
            <path d="M45 22l8-9 5 6 3-3 8 7M47 25h20"/>
            <circle cx="61.8" cy="11.9" r="2.2"/>
            <path d="M1 11q8-5 17 0t17 0l10-3M1 16q8-5 17 0t17 0l7-2M1 21q8-5 17 0t17 0l7-2M1 26q8-5 17 0t17 0l8-2"/>
          </svg>
        </div>
      </section>
    </div>
    <div class="photo-zoom dark" role="group" aria-label="照片缩放">
      <button id="zoomOut" title="缩小 (−)" aria-label="缩小">${icon('M5 12h14')}</button>
      <output id="zoomLevel" aria-label="当前倍率"></output>
      <button id="zoomIn" title="放大 (+)" aria-label="放大">${icon('M5 12h14M12 5v14')}</button>
      <i></i>
      <button id="zoomReset" title="恢复完整照片 (0)" aria-label="恢复完整照片">${icon('M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5M8 9h8v6H8z')}</button>
    </div>
    <button class="round dark" id="next" aria-label="下一张" title="下一张 (→)">${icon('m9 5 7 7-7 7')}</button>
  </dialog>`

type Save = (f: PhotoFrame) => Promise<boolean> | void
type Point = { x: number; y: number }
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const center = { x: 0, y: 0 }
const MAX_ZOOM = 8
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const pointers = new Map<number, Point>()
let zoom = 1
let pan = { ...center }
let frame: PhotoFrame | undefined
let sequence = 0
let tap: { point: Point; time: number } | undefined
let touchStart: Point | undefined
let motionUrl: string | undefined
let motionVideo: HTMLVideoElement | undefined

function media() {
  return el('print').querySelector<HTMLCanvasElement | HTMLVideoElement>('canvas, video')
}
function mediaSize(node: HTMLCanvasElement | HTMLVideoElement) {
  return node instanceof HTMLVideoElement
    ? { width: node.videoWidth, height: node.videoHeight }
    : { width: node.width, height: node.height }
}

// 位移用预览区内的 CSS 像素表示。到达图像边缘就停止，避免拖出空白。
function draw() {
  const viewport = el('print')
  const image = media()
  if (!image) return
  const maxX = Math.max(0, (image.offsetWidth * zoom - viewport.clientWidth) / 2)
  const maxY = Math.max(0, (image.offsetHeight * zoom - viewport.clientHeight) / 2)
  pan.x = clamp(pan.x, -maxX, maxX)
  pan.y = clamp(pan.y, -maxY, maxY)
  image.style.transform = `translate(${pan.x}px,${pan.y}px) scale(${zoom})`
  viewport.classList.toggle('zoomed', zoom > 1)
  viewport.classList.toggle('dragging', pointers.size > 0)
  el('zoomLevel').textContent = Math.round(zoom * 100) + '%'
  el<HTMLButtonElement>('zoomOut').disabled = zoom === 1
  el<HTMLButtonElement>('zoomIn').disabled = zoom === MAX_ZOOM
}

function fit() {
  const viewport = el('print')
  const image = media()
  if (!image || !viewport.clientWidth || !viewport.clientHeight) return
  const { width, height } = mediaSize(image)
  if (!width || !height) return
  const k = Math.min(viewport.clientWidth / width, viewport.clientHeight / height)
  image.style.width = width * k + 'px'
  image.style.height = height * k + 'px'
  draw()
}

function paintMotion() {
  const bar = document.getElementById('motionBar')
  if (!bar || !motionVideo) return
  const toggle = el<HTMLButtonElement>('motionToggle')
  const sound = el<HTMLButtonElement>('motionSound')
  let label = '暂停'
  let aria = '暂停动态照片'
  if (motionVideo.ended) {
    label = '再播一次'
    aria = '再播放一次动态照片'
  } else if (motionVideo.paused) {
    label = '继续'
    aria = '继续播放动态照片'
  }
  toggle.textContent = label
  toggle.setAttribute('aria-label', aria)
  sound.textContent = motionVideo.muted ? '开启声音' : '关闭声音'
  sound.setAttribute('aria-label', motionVideo.muted ? '开启动态照片声音' : '关闭动态照片声音')
}

function clearMotion() {
  const video = motionVideo
  motionVideo = undefined
  if (video) {
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  if (motionUrl) URL.revokeObjectURL(motionUrl)
  motionUrl = undefined
  const bar = document.getElementById('motionBar')
  if (bar) bar.hidden = true
}

// 动态照片：用视频替换大图中的静态封面。播放失败时保持静态图，不打断参观。
export function showMotion(target: PhotoFrame, blob: Blob, type: string) {
  clearMotion()
  if (frame !== target) return Promise.reject(Error('照片已切换'))
  const url = URL.createObjectURL(new Blob([blob], { type: type || blob.type || 'video/mp4' }))
  const video = document.createElement('video')
  video.loop = false
  video.muted = true
  video.playsInline = true
  video.setAttribute('playsinline', '')
  video.preload = 'auto'
  video.disablePictureInPicture = true
  video.src = url
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const timer = window.setTimeout(() => finish(Error('动态照片加载超时')), 20000)
    const cleanup = () => {
      window.clearTimeout(timer)
      video.onloadedmetadata = null
      video.onerror = null
    }
    function finish(error?: Error) {
      if (settled) return
      settled = true
      cleanup()
      if (!error && (frame !== target || !video.videoWidth || !video.videoHeight))
        error = Error('动态照片已失效')
      if (error) {
        video.pause()
        video.removeAttribute('src')
        video.load()
        URL.revokeObjectURL(url)
        reject(error)
        return
      }
      motionUrl = url
      motionVideo = video
      clearGestures()
      el('print').replaceChildren(video)
      el<HTMLDialogElement>('viewer').style.setProperty(
        '--aspect',
        String(video.videoWidth / video.videoHeight),
      )
      fit()
      const bar = el('motionBar')
      bar.hidden = false
      video.addEventListener('play', paintMotion)
      video.addEventListener('pause', paintMotion)
      video.addEventListener('ended', paintMotion)
      paintMotion()
      void video.play().catch(() => paintMotion())
      resolve()
    }
    video.onloadedmetadata = () => finish()
    video.onerror = () => finish(Error('无法播放这个动态照片视频'))
    video.load()
  })
}

function local(e: MouseEvent): Point {
  const b = el('print').getBoundingClientRect()
  return { x: e.clientX - b.left - b.width / 2, y: e.clientY - b.top - b.height / 2 }
}

// 用缩放前后的手势中心计算平移量，让手指或光标下面的细节保持原位。
function magnify(target: number, before = center, after = before) {
  const next = clamp(target, 1, MAX_ZOOM)
  const k = next / zoom
  pan = { x: after.x + (pan.x - before.x) * k, y: after.y + (pan.y - before.y) * k }
  zoom = next
  draw()
}

function clearGestures() {
  const viewport = el('print')
  for (const id of pointers.keys())
    if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id)
  pointers.clear()
  zoom = 1
  pan = { ...center }
  touchStart = undefined
  tap = undefined
}

function enableGestures() {
  const viewport = el('print')
  const toggle = (point: Point) => magnify(zoom > 1 ? 1 : 2.5, point)
  let lastTouch = 0
  viewport.addEventListener('dblclick', (e) => {
    // 部分触屏会在两个 pointerup 后另发一次模拟鼠标双击。
    if (performance.now() - lastTouch > 500) toggle(local(e))
  })
  viewport.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1)
      magnify(zoom * Math.exp(-delta * 0.0025), local(e))
    },
    { passive: false },
  )
  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointers.size >= 2) return
    const point = local(e)
    viewport.focus({ preventScroll: true })
    viewport.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, point)
    touchStart = e.pointerType === 'touch' && pointers.size === 1 ? point : undefined
    if (!touchStart) tap = undefined
    draw()
  })
  viewport.addEventListener('pointermove', (e) => {
    const previous = pointers.get(e.pointerId)
    if (!previous) return
    const current = local(e)
    if (touchStart && distance(touchStart, current) > 7) touchStart = undefined
    pointers.set(e.pointerId, current)
    if (pointers.size === 1) {
      if (zoom > 1) magnify(zoom, previous, current)
      return
    }
    for (const [id, other] of pointers) {
      if (id === e.pointerId) continue
      const k = distance(current, other) / Math.max(1, distance(previous, other))
      magnify(zoom * k, middle(previous, other), middle(current, other))
    }
  })
  function end(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return
    if (e.pointerType === 'touch') lastTouch = performance.now()
    if (e.type === 'pointerup' && touchStart && distance(touchStart, local(e)) < 8) {
      const point = local(e)
      if (tap && lastTouch - tap.time < 310 && distance(point, tap.point) < 24) {
        toggle(point)
        tap = undefined
      } else tap = { time: lastTouch, point }
    }
    touchStart = undefined
    draw()
  }
  viewport.addEventListener('pointerup', end)
  viewport.addEventListener('pointercancel', end)
  viewport.addEventListener('lostpointercapture', end)
  new ResizeObserver(fit).observe(viewport)
  el('zoomIn').onclick = () => magnify(zoom * 1.25)
  el('zoomOut').onclick = () => magnify(zoom / 1.25)
  el('zoomReset').onclick = () => magnify(1)
}

export function initViewer(save: Save) {
  enableGestures()
  const title = el('description')
  const body = el<HTMLTextAreaElement>('storyBody')
  const status = el('saveStatus')
  el('editTitle').onclick = () => {
    title.focus()
    const range = document.createRange()
    range.selectNodeContents(title)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }
  const toggleMotion = () => {
    if (!motionVideo) return
    if (motionVideo.ended) {
      motionVideo.currentTime = 0
      void motionVideo.play().catch(() => paintMotion())
    } else if (motionVideo.paused) void motionVideo.play().catch(() => paintMotion())
    else motionVideo.pause()
  }
  el('motionToggle').onclick = (e) => {
    e.stopPropagation()
    toggleMotion()
  }
  el('motionSound').onclick = (e) => {
    e.stopPropagation()
    if (!motionVideo) return
    motionVideo.muted = !motionVideo.muted
    if (!motionVideo.muted && motionVideo.paused) void motionVideo.play().catch(() => {})
    paintMotion()
  }
  el('viewer').addEventListener('keydown', (e) => {
    if (e.target === title || e.target === body) {
      if (e.key !== 'Escape' || e.isComposing) e.stopPropagation()
      if (e.target === title && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        body.focus()
      }
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === ' ' && motionVideo && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault()
      toggleMotion()
      return
    }
    if (e.key === '+' || e.key === '=') magnify(zoom * 1.25)
    else if (e.key === '-') magnify(zoom / 1.25)
    else if (e.key === '0') magnify(1)
    else return
    e.preventDefault()
  })
  if (document.body.classList.contains('visitor')) {
    title.removeAttribute('contenteditable')
    title.removeAttribute('role')
    title.dataset.placeholder = ''
    body.readOnly = true
    body.placeholder = ''
    return
  }
  title.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') e.preventDefault()
  })
  async function change() {
    if (!frame) return
    const caption = (title.textContent ?? '').replace(/[\r\n]+/g, ' ')
    if (frame.data.caption === caption && (frame.data.story ?? '') === body.value) return
    frame.data.caption = caption
    frame.data.story = body.value
    const version = ++sequence
    status.textContent = '正在保存…'
    let ok: boolean | void
    try {
      ok = await save(frame)
    } catch {
      ok = false
    }
    if (version !== sequence) return
    status.textContent = ok === false ? '保存失败，请导出备份' : ok ? '已保存到本机' : '修改自动保存'
    status.classList.toggle('failed', ok === false)
  }
  title.addEventListener('input', change)
  body.addEventListener('input', change)
}

export function displayPhoto(f: PhotoFrame, frames: PhotoFrame[]) {
  clearMotion()
  clearGestures()
  frame = f
  sequence++
  const { data: d } = f
  const picture = d.demo ? artwork(d.month, d.demo, 1600) : f.image
  const dialog = el<HTMLDialogElement>('viewer')
  dialog.style.setProperty('--aspect', String(picture.width / picture.height))
  el('print').replaceChildren(picture)
  el('description').textContent = d.caption
  el('date').textContent = d.date || d.month + ' 月'
  el('count').textContent = two(frames.indexOf(f) + 1) + ' / ' + two(frames.length)
  el('prev').hidden = el('next').hidden = frames.length < 2
  el('saveStatus').textContent = '修改自动保存'
  el('saveStatus').classList.remove('failed')
  const body = el<HTMLTextAreaElement>('storyBody')
  body.value = d.story ?? ''
  if (!dialog.open) dialog.showModal()
  el('print').focus({ preventScroll: true })
  el('description').scrollTop = body.scrollTop = 0
  fit()
}

export function upgradePhoto(image: HTMLCanvasElement) {
  if (!frame || motionVideo) return
  el('print').replaceChildren(image)
  fit()
}

export function releaseViewer() {
  sequence++
  clearMotion()
  frame = undefined
  clearGestures()
  el('print').replaceChildren()
}
