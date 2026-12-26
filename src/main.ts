import './style.css'
import { bindArrange } from './ui/arrange'
import { Exhibition, buildOfflineGallery, visitor } from './storage/publication'
import {
  WebGLRenderer,
  Scene,
  PerspectiveCamera,
  Vector3,
  SRGBColorSpace,
  ACESFilmicToneMapping,
} from 'three'
import { loadRoom } from './scene/room'
import { PhotoFrame } from './scene/photoFrame'
import { PhotoWall } from './scene/photoWall'
import { Walk, aim, type Pose } from './controls/walk'
import { listPhotos, decode, sourceFile, two, type Entry } from './data/photos'
import { artwork } from './data/art'
import { Picker } from './interaction/pick'
import { Editor } from './interaction/edit'
import { bindImport } from './interaction/importer'
import { Journey } from './controls/journey'
import { Gramophone } from './audio/gramophone'
import { bindStick } from './ui/stick'
import { bindSizing } from './ui/sizing'
import { displayPhoto, initViewer, releaseViewer, showMotion, upgradePhoto } from './ui/viewer'
import { Album } from './storage/db'
import {
  el,
  interfaceHTML,
  notice,
  setTour,
  monthIndex,
  showEditor,
  styleChoice,
  viewer,
} from './ui/overlay'

interface Check {
  panels: number
  titles: number
  photos: number
  colliders: number
  baked: boolean
  fallback: boolean
  flying: boolean
  preview: boolean
  tunnel: boolean
  progress: number
  position: number[]
  quaternion: number[]
  music: boolean
  gramophone: boolean
  gramophoneAt: { x: number; y: number } | null
  frames: {
    id: string
    month: number
    x: number
    y: number
    caption: string
    shape: string
    width: number
    height: number
    story: string
    motion: boolean
  }[]
}
declare global {
  interface Window {
    galleryCheck?: () => Check
  }
}

const canvas = el<HTMLCanvasElement>('scene')
const loading = el('loading')
const bar = loading.querySelector('progress')!
const tick = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
async function start() {
  interfaceHTML()
  const touch =
    matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && innerWidth <= 900)
  if (touch) document.body.classList.add('touch')
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.shadowMap.enabled = false
  const scene = new Scene()
  const journey = new Journey()
  const camera = new PerspectiveCamera(60, 1, 0.1, 80)
  let dirty = true
  const invalidate = () => {
    dirty = true
  }
  function resize() {
    invalidate()
    renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    renderer.setSize(innerWidth, innerHeight, false)
    journey.view?.resize(innerWidth, innerHeight)
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize', resize)
  const album = new Album(notice)
  const exhibition = new Exhibition(album)
  // PMREM 需要可渲染的半浮点纹理。旧手机只用留声机原有的烘焙光照。
  const reflections =
    renderer.extensions.has('EXT_color_buffer_float') ||
    renderer.extensions.has('EXT_color_buffer_half_float')
  const [room, entries] = await Promise.all([
    loadRoom(notice, reflections),
    exhibition.load(listPhotos()),
  ])
  scene.add(room.root)
  const { panels, spawn, colliders } = room
  initViewer((f) => (visitor ? undefined : album.save(f.data)))
  const walk = new Walk(camera, spawn, colliders)
  const stick = bindStick(walk)
  const entrance = walk.snapshot()
  const pick = new Picker(camera, canvas, panels)
  if (room.gramophone) pick.registerHotspot('gramophone', room.gramophone.parts)
  let gramophoneFocus: Vector3 | undefined
  if (room.gramophone) {
    // 斜向号角和唱盘之间有空隙，定位到真实可点击的唱片中心。
    const record = room.gramophone.records[0]
    if (record) gramophoneFocus = record.getWorldPosition(new Vector3())
  }
  const walls = panels.map((panel) => new PhotoWall(panel))
  const frames = () => walls.flatMap((w) => w.frames)
  const small = matchMedia('(max-width: 700px)').matches
  const edge = small ? 420 : 640
  function mount(data: Entry, image: HTMLCanvasElement) {
    const wall = walls[data.month - 1]
    const f = new PhotoFrame(wall.panel, data, image)
    wall.frames.push(f)
    pick.register(f)
    return f
  }
  function original(d: Entry) {
    return visitor ? exhibition.picture(d.file) : d.local ? album.file(d.id) : sourceFile(d.file)
  }
  function motion(d: Entry) {
    if (!d.motion) return Promise.reject<Blob>(Error('这不是动态照片'))
    if (visitor) return exhibition.motion(d.motion.file)
    if (d.local)
      return album.motion(d.id).then((blob) => {
        if (!blob) throw Error('动态照片视频已丢失')
        return blob
      })
    return Promise.reject<Blob>(Error('动态照片视频不在本机'))
  }
  let failed = 0,
    firstFailed = ''
  for (const [i, data] of entries.entries()) {
    try {
      const picture = data.demo
        ? artwork(data.month, data.demo, small ? 330 : 440)
        : await decode(await original(data), edge)
      if (data.demo && !data.style)
        data.style =
          (data.demo + data.month) % 4 === 1
            ? 'wood'
            : (data.demo + data.month) % 5 === 1
              ? 'instant'
              : 'white'
      mount(data, picture)
    } catch {
      if (!firstFailed) firstFailed = data.file
      failed++
    }
    if (i % 12 === 0) {
      bar.value = 15 + (80 * (i + 1)) / entries.length
      await tick()
    }
  }
  walls.forEach((w) => w.layout())
  if (failed) notice('未能加载 ' + firstFailed + (failed > 1 ? ' 等 ' + failed + ' 张照片' : ''))
  let clearUndo: () => void = () => {}
  const editor = new Editor(
    pick,
    (d) => {
      clearUndo()
      void album.save(d)
      invalidate()
    },
    (f) => {
      clearUndo()
      const wall = walls[f.data.month - 1]
      pick.remove(f)
      wall.remove(f)
      const neighbors: Entry[] = []
      for (const other of wall.frames) {
        if (!other.data.placement) {
          other.data.anchor = { ...other.pose }
          neighbors.push(other.data)
        }
      }
      void album.save(f.data, undefined, neighbors)
      refreshToggle()
      invalidate()
      notice('照片已移除，已保留空位')
    },
    showEditor,
  )
  const updateGrip = bindSizing(editor, camera)
  let touring = false,
    tourMonth = 0,
    rest = 0,
    activeMonth = 0
  let previous: Pose | undefined, viewed: PhotoFrame | undefined
  const guide = el<HTMLDialogElement>('guide')
  function interrupt() {
    if (touring) {
      touring = false
      setTour(false)
      walk.stop()
    }
  }
  function toggleEdit(enabled: boolean) {
    if (visitor) return
    interrupt()
    document.body.classList.toggle('editing', enabled)
    editor.enabled = enabled
    editor.select()
    el('edit').setAttribute('aria-pressed', String(enabled))
    el('toolbox').hidden = !enabled
    el('hints').hidden = enabled
    if (enabled) notice('拖入照片或视频挂上展板，点击相框编辑')
  }
  function visit(m: number) {
    if (journey.view) return journey.jump(m)
    stick.cancel()
    if (viewed) back()
    editor.select()
    pick.hover()
    const panel = panels[m - 1]
    const target = panel.center.clone()
    const distance = Math.min(6.2, Math.max(2.85, 2.65 / camera.aspect))
    const position = target.clone().addScaledVector(panel.normal, distance)
    position.y = entrance.position.y
    activeMonth = m
    monthIndex(m)
    walk.fly(aim(position, target), touring ? 1.35 : 0.88)
    if (touring) {
      tourMonth = m
      rest = 3
      setTour(true, m)
    }
  }
  function home() {
    if (journey.view) return leaveJourney()
    stick.cancel()
    if (viewed) back()
    interrupt()
    editor.select()
    activeMonth = 0
    monthIndex(0)
    walk.fly(entrance, 0.95)
  }
  function open(f: PhotoFrame) {
    if (!journey.view) previous ??= walk.snapshot()
    else journey.stop()
    viewed = f
    pick.hover()
    const center = f.group.getWorldPosition(new Vector3())
    const distance = Math.hypot(f.pose.width, f.pose.width / f.aspect) * 1.2
    const pos = center.clone().addScaledVector(f.panel.normal, Math.max(0.29, distance))
    const show = () => {
      displayPhoto(f, walls[f.data.month - 1].frames)
      if (!f.data.demo) {
        const clip = f.data.motion
        if (clip) {
          void motion(f.data)
            .then((blob) => showMotion(f, blob, clip.type))
            .catch(() => {
              if (viewed === f && viewer().open) notice('动态照片视频读取失败，先显示静态照片')
            })
        }
        // 常驻内存只保留墙面缩略图，查看时再解码最长边 1600px 的版本。
        void Promise.resolve(original(f.data))
          .then((blob) => decode(blob))
          .then((image) => {
            if (viewed === f && viewer().open) upgradePhoto(image)
          })
          .catch(() => {
            if (!clip) notice('暂时只能查看缩略图')
          })
      }
    }
    if (journey.view) return show()
    if (viewer().open) show()
    walk.fly(aim(pos, center), 0.8, () => {
      if (!viewer().open) show()
    })
  }
  function step(dir: number) {
    if (!viewed) return
    const list = walls[viewed.data.month - 1].frames
    open(list[(list.indexOf(viewed) + dir + list.length) % list.length])
  }
  function back() {
    if (viewer().open) viewer().close()
    releaseViewer()
    if (editor.selected) showEditor(editor.selected)
    if (previous) walk.fly(previous, 0.8)
    previous = undefined
    viewed = undefined
    canvas.focus()
    invalidate()
  }
  function stopInput() {
    interrupt()
    if (walk.flying && !viewed) walk.stop()
  }

  if (!visitor) clearUndo = bindArrange(walls, editor, album, () => activeMonth, invalidate)
  exhibition.bind(
    frames,
    original,
    () => {
      walk.clearKeys()
      interrupt()
    },
    failed,
    motion,
  )
  const gramophone = new Gramophone(album, !visitor)
  function reloadMusic() {
    void exhibition.music().then((source) => {
      if (source) gramophone.loadExternal(source.src, source.name, true)
      else gramophone.unload()
    })
  }
  function gramophoneClick() {
    if (visitor) {
      if (!gramophone.music.name) return notice('留声机里还没有音乐')
      gramophone.toggle()
      notice(gramophone.music.playing ? '正在播放：' + gramophone.music.name : '音乐已暂停')
      return
    }
    gramophone.openDialog()
  }
  void exhibition.music().then((source) => {
    if (source) {
      gramophone.loadExternal(source.src, source.name, true)
      return
    }
    if (visitor) return
    try {
      if (!localStorage.getItem('annual-memories.music-tip')) {
        localStorage.setItem('annual-memories.music-tip', '1')
        notice('入口后方新设了音乐角，点击留声机可以添加背景音乐')
      }
    } catch {
      /* 忽略存储异常 */
    }
  })
  const { hasPreview, refreshToggle } = visitor
    ? { hasPreview: () => false, refreshToggle: () => {} }
    : bindImport({
        clearUndo,
        walls,
        album,
        editor,
        pick,
        edge,
        mount,
        invalidate,
        activeMonth: () => activeMonth,
        visit,
        stop: stopInput,
        refreshMusic: reloadMusic,
      })
  el('inspect').onclick = () => {
    if (editor.selected) open(editor.selected)
  }
  function leaveJourney() {
    journey.close()
    monthIndex(activeMonth)
    invalidate()
  }
  el('return').onclick = leaveJourney
  el('tunnel').onclick = () => {
    if (!frames().length) return notice('请先添加照片')
    resetControls()
    toggleEdit(false)
    walk.stop()
    pick.hover()
    el('handle').hidden = true
    el('note').hidden = true
    journey.start(frames())
    invalidate()
  }
  const tour = el('tour')
  tour.onclick = () => {
    if (touring) {
      interrupt()
      return
    }
    if (editor.enabled) toggleEdit(false)
    touring = true
    visit(1)
  }
  for (const event of ['pointerdown', 'wheel', 'keydown', 'touchstart', 'dragover'] as const) {
    window.addEventListener(
      event,
      (e) => {
        const activating =
          e.target instanceof Node &&
          tour.contains(e.target) &&
          (event === 'pointerdown' ||
            event === 'touchstart' ||
            (e instanceof KeyboardEvent && ['Enter', ' '].includes(e.key)))
        if (!activating) interrupt()
        if (viewed && !viewer().open && event === 'pointerdown' && e.target !== canvas) back()
      },
      { capture: true, passive: true },
    )
  }
  for (const event of [
    'pointerdown',
    'pointerup',
    'pointermove',
    'pointerout',
    'pointercancel',
    'click',
    'change',
    'wheel',
    'keydown',
    'dragover',
    'drop',
    'dragleave',
    'dragend',
    'fullscreenchange',
  ]) {
    window.addEventListener(event, invalidate, { capture: true, passive: true })
  }
  el('brand').onclick = el('home').onclick = home
  el('help').onclick = () => {
    resetControls()
    guide.showModal()
  }
  el('dismiss').onclick = () => guide.close()
  guide.onclick = (e) => {
    if (e.target !== guide) return
    const rect = guide.getBoundingClientRect()
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      guide.close()
  }
  el('fullscreen').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      notice('当前浏览器暂不支持全屏')
    }
  }
  el('edit').onclick = () => toggleEdit(!editor.enabled)
  el('calendar').onclick = () => visit(activeMonth || 1)
  document.querySelectorAll<HTMLButtonElement>('[data-month]').forEach((button) => {
    button.onclick = () => visit(Number(button.dataset.month))
  })
  el('prev').onclick = () => step(-1)
  el('next').onclick = () => step(1)
  el('close').onclick = back
  viewer().onclick = (e) => {
    if (e.target === viewer()) back()
  }
  viewer().oncancel = (e) => {
    e.preventDefault()
    back()
  }
  el('rotate').onclick = () => editor.act('rotate')
  el('delete').onclick = () => editor.act('delete')
  el('frameStyle').onchange = () => editor.act(styleChoice())
  el('caption').oninput = () => {
    const f = editor.selected
    if (!f) return
    f.data.caption = el<HTMLInputElement>('caption').value
    void album.save(f.data)
  }
  for (const id of ['export', 'zip'])
    el(id).onclick = () => {
      void album.download(frames(), id === 'zip').catch(() => notice('导出失败，请检查浏览器存储空间'))
    }
  el('share').onclick = async () => {
    const button = el<HTMLButtonElement>('share')
    if (button.disabled) return
    button.disabled = true
    try {
      // 优先弹出系统「另存为」窗口，由自己选保存位置；浏览器不支持或写入被拒绝时退回普通下载。
      type SaveStream = {
        write(data: Blob): Promise<void>
        close(): Promise<void>
        abort?(): Promise<void>
      }
      type SaveHandle = { createWritable(): Promise<SaveStream> }
      type SavePicker = (options: {
        suggestedName?: string
        types?: { description?: string; accept: Record<string, string[]> }[]
      }) => Promise<SaveHandle>
      const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker
      let stream: SaveStream | undefined
      if (typeof picker === 'function') {
        try {
          const handle = await picker.call(window, {
            suggestedName: '年度回忆-离线展厅.html',
            types: [{ description: '年度回忆离线展厅', accept: { 'text/html': ['.html'] } }],
          })
          // 必须在用户手势仍然有效时立即创建写入流：打包离线展厅可能耗时数秒，
          // 打包完再调用 createWritable 会被浏览器以「不在允许的上下文」拒绝。
          stream = await handle.createWritable()
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') {
            notice('已取消分享')
            return
          }
          stream = undefined
        }
      }
      const saveDownload = (file: Blob, message: string) => {
        const url = URL.createObjectURL(file)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = '年度回忆-离线展厅.html'
        anchor.style.display = 'none'
        document.body.append(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 120000)
        notice(message)
      }
      let file: Blob
      try {
        const audio = (await album.audio()) ?? null
        file = await buildOfflineGallery(
          frames(),
          original,
          (done, total) => {
            notice(total ? '正在打包离线展厅 ' + done + ' / ' + total : '正在打包离线展厅…')
          },
          audio,
          motion,
        )
      } catch (error) {
        if (stream?.abort) await stream.abort().catch(() => {})
        throw error
      }
      const size = Math.max(0.1, Math.round((file.size / 1048576) * 10) / 10)
      if (stream) {
        try {
          await stream.write(file)
          await stream.close()
          notice('已保存 年度回忆-离线展厅.html（' + size + ' MB）到所选位置，发给朋友双击打开即可')
          return
        } catch {
          if (stream.abort) await stream.abort().catch(() => {})
          saveDownload(
            file,
            '无法写入所选位置，已改为下载 年度回忆-离线展厅.html（' + size + ' MB），发给朋友双击打开即可',
          )
          return
        }
      }
      saveDownload(
        file,
        '已开始下载 年度回忆-离线展厅.html（' + size + ' MB），发给朋友双击打开即可',
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      notice(/[\u4e00-\u9fff]/.test(message) ? message : '导出失败，请检查浏览器存储空间后重试')
    } finally {
      button.disabled = false
    }
  }
  type Press = {
    id: number
    tap: boolean
    x: number
    y: number
    startX: number
    startY: number
    frame?: PhotoFrame
    spot?: string
    moved: boolean
  }
  let pressed: Press | undefined
  // 左摇杆、隧道方向键和画布独立捕获各自的手指。双手操作期间不触发点按。
  for (const id of ['stick', 'forward', 'rewind']) {
    el(id).addEventListener('pointerdown', () => {
      if (pressed) pressed.tap = false
    })
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (pressed || e.button !== 0 || viewed) return
    if (e.pointerType === 'touch') e.preventDefault()
    stopInput()
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(e.pointerId)
    const tap = !stick.held() && !journey.steering
    const x = e.clientX,
      y = e.clientY,
      frame = !tap ? undefined : journey.view ? journey.view.pick(x, y) : pick.photo(x, y),
      spot = !tap || journey.view ? undefined : pick.hotspot(x, y)
    pressed = { id: e.pointerId, tap, x, y, startX: x, startY: y, frame, spot, moved: false }
    if (editor.enabled && frame) editor.start(frame, x, y)
  })
  canvas.addEventListener('pointermove', (e) => {
    if (viewed || (pressed && e.pointerId !== pressed.id)) return
    const x = e.clientX,
      y = e.clientY
    if (!pressed) {
      if (e.pointerType === 'touch') return
      if (journey.view) canvas.style.cursor = journey.view.pick(x, y) ? 'pointer' : 'grab'
      else if (!walk.flying)
        pick.hover(pick.photo(x, y), Boolean(pick.hotspot(x, y)))
      return
    }
    if (!pressed.moved && Math.hypot(x - pressed.startX, y - pressed.startY) < 4) return
    pressed.moved = true
    pick.hover()
    canvas.style.cursor = 'grabbing'
    if (editor.enabled && pressed.frame) editor.move(x, y)
    else if (journey.view) journey.view.look(x - pressed.x, y - pressed.y)
    else walk.look(x - pressed.x, y - pressed.y)
    pressed.x = x
    pressed.y = y
  })
  function release(e: PointerEvent) {
    if (pressed?.id !== e.pointerId) return
    const { frame, spot, moved, tap } = pressed
    const clicked = tap && !moved && e.type === 'pointerup'
    pressed = undefined
    if (editor.enabled) {
      editor.end(moved)
      if (!frame && clicked) editor.select()
    } else if (clicked && frame) open(frame)
    if (clicked && spot) gramophoneClick()
    pick.hover()
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('lostpointercapture', release)
  canvas.addEventListener('pointerleave', () => {
    if (!pressed) pick.hover()
  })
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (journey.view) {
        e.preventDefault()
        journey.scroll(e.deltaY * (e.deltaMode === 1 ? 20 : 1))
        return
      }
      if (!editor.enabled) return
      const frame = pick.photo(e.clientX, e.clientY) ?? editor.selected
      if (!frame) return
      e.preventDefault()
      editor.resize(frame, e.deltaY * (e.deltaMode === 1 ? 18 : 1))
    },
    { passive: false },
  )
  window.addEventListener('keydown', (e) => {
    if (
      guide.open ||
      document.querySelector('#shareDialog[open], #audioDialog[open]') ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey
    )
      return
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
      if (e.key === 'Escape' || e.key === 'Enter') canvas.focus()
      return
    }
    if (viewed) {
      if (e.key === 'Escape') {
        e.preventDefault()
        back()
      } else if (e.key === 'ArrowRight') step(1)
      else if (e.key === 'ArrowLeft') step(-1)
      return
    }
    if (journey.view) {
      if (e.key === 'Escape') leaveJourney()
      else if (['KeyW', 'KeyS', 'ArrowDown', 'ArrowUp', 'Space'].includes(e.code)) {
        e.preventDefault()
        if (!e.repeat) journey.key(e.code, true)
      }
      return
    }
    if (e.key === 'Escape') {
      if (editor.selected) editor.select()
      else if (editor.enabled) toggleEdit(false)
    }
    if (e.code === 'KeyR') editor.act('rotate')
    if (e.key === 'Delete') editor.act('delete')
    if (/^Key[WASD]$|^Arrow(Up|Down|Left|Right)$/.test(e.code)) {
      e.preventDefault()
      walk.key(e.code, true)
      pick.hover()
    }
  })
  window.addEventListener('keyup', (e) => {
    walk.key(e.code, false)
    journey.key(e.code, false)
  })
  function resetControls() {
    const lastPress = pressed
    pressed = undefined
    if (lastPress) {
      if (editor.enabled) editor.end(lastPress.moved)
      if (canvas.hasPointerCapture(lastPress.id)) canvas.releasePointerCapture(lastPress.id)
      pick.hover()
    }
    stick.cancel()
    walk.clearKeys()
    journey.stop()
    interrupt()
  }
  window.addEventListener('blur', resetControls)
  window.addEventListener('pagehide', resetControls)

  let last = 0,
    request = 0
  const lastView = walk.snapshot()
  function render(time: number) {
    if (document.hidden) return
    const dt = last ? (time - last) * 0.001 : 0
    last = time
    if (journey.view) {
      if (!viewed && !guide.open) journey.render(renderer, dt)
      request = requestAnimationFrame(render)
      return
    }
    const traveling = walk.flying
    walk.update(dt)
    // 播放音乐时转动留声机唱片，并持续重绘。
    if (dt > 0 && gramophone.music.playing && room.gramophone) {
      for (const record of room.gramophone.records) record.rotation.y += Math.min(dt, 0.1) * 4.2
      dirty = true
    }
    if (touring && !traveling && !walk.flying) {
      rest -= dt
      if (rest <= 0) {
        if (tourMonth < 12) visit(tourMonth + 1)
        else interrupt()
      }
    }
    // 静止时不重复提交整间展厅的绘制指令。
    const moved =
      !lastView.position.equals(camera.position) || !lastView.quaternion.equals(camera.quaternion)
    if ((moved || dirty || traveling) && !walk.flying && !viewed) {
      const current = pick.board(innerWidth / 2, innerHeight / 2)?.panel.month ?? 0
      if (activeMonth !== current) {
        activeMonth = current
        monthIndex(current)
      }
    }
    if (moved || dirty || traveling) {
      renderer.render(scene, camera)
      updateGrip()
      lastView.position.copy(camera.position)
      lastView.quaternion.copy(camera.quaternion)
      dirty = false
    }
    request = requestAnimationFrame(render)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(request)
      resetControls()
    } else {
      last = 0
      invalidate()
      request = requestAnimationFrame(render)
    }
  })
  bar.value = 100
  renderer.render(scene, camera)
  loading.remove()
  request = requestAnimationFrame(render)
  window.galleryCheck = () => ({
    panels: panels.length,
    colliders: colliders.length,
    baked: room.baked,
    fallback: room.fallback,
    photos: frames().length,
    tunnel: Boolean(journey.view),
    progress: journey.view?.progress ?? 0,
    position: camera.position.toArray(),
    quaternion: (journey.view?.camera ?? camera).quaternion.toArray(),
    music: gramophone.music.playing,
    gramophone: Boolean(room.gramophone),
    gramophoneAt: gramophoneFocus
      ? (() => {
          const pos = gramophoneFocus.clone().project(camera)
          return { x: ((1 + pos.x) * innerWidth) / 2, y: ((1 - pos.y) * innerHeight) / 2 }
        })()
      : null,
    flying: walk.flying,
    preview: hasPreview(),
    titles: panels.filter((p) => room.root.getObjectByName('title_' + two(p.month))).length,
    frames: frames().map((f) => {
      const pos = f.body.getWorldPosition(new Vector3()).project(camera)
      const { id, month, caption } = f.data
      return {
        id,
        month,
        caption,
        story: f.data.story ?? '',
        shape: f.shape,
        motion: Boolean(f.data.motion),
        width: f.pose.width,
        height: f.pose.width / f.aspect,
        x: ((1 + pos.x) * innerWidth) / 2,
        y: ((1 - pos.y) * innerHeight) / 2,
      }
    }),
  })
}
start().catch((e: unknown) => {
  const message = document.createElement('span')
  message.textContent =
    e instanceof Error && e.name === 'GalleryUnavailable'
      ? e.message
      : '无法启动三维展厅，请确认浏览器已启用 WebGL 2。'
  const retry = document.createElement('button')
  retry.className = 'glass'
  retry.textContent = '重新加载'
  retry.onclick = () => location.reload()
  loading.classList.add('loadError')
  loading.replaceChildren(message, retry)
  console.error(e)
})
