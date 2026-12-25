import './publication.css'
import qrcode from 'qrcode-generator'
import { decode, motionExt, two, type Entry } from '../data/photos'
import { parseRecord, readBatch } from '../data/import'
import type { PhotoFrame } from '../scene/photoFrame'
import { el } from '../ui/overlay'
import type { Album, AudioTrack } from './db'

const mode = document.documentElement.dataset.gallery
export const visitor = mode === 'view'
const online = mode === 'edit'
const SITE_KEY = 'annual-memories.site'
const SHARE_KEY = 'annual-memories.share'
function normalizeSite(value: string) {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return ''
    return url.origin
  } catch {
    return ''
  }
}
function readStored(key: string) {
  try {
    return normalizeSite(localStorage.getItem(key) || '')
  } catch {
    return ''
  }
}
type OfflinePack = {
  version: string
  photos: Entry[] | null
  images: Record<string, string>
  motions?: Record<string, { type: string; data: string }>
  audio?: { name: string; type: string; data: string } | null
}
let offlinePack: OfflinePack | undefined
// 「导出离线展厅」生成的单文件里，清单和照片都以 JSON 形式内嵌在这个标签中。
function readOfflinePack() {
  if (offlinePack !== undefined) return offlinePack
  const node = document.getElementById('galleryOffline')
  if (!node) return undefined
  try {
    const data = JSON.parse(node.textContent || '') as OfflinePack
    if (
      data &&
      typeof data.version === 'string' &&
      Array.isArray(data.photos) &&
      data.images &&
      typeof data.images === 'object'
    )
      offlinePack = data
  } catch {
    offlinePack = undefined
  }
  return offlinePack
}
function packBlob(data: string, type = 'image/jpeg') {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type })
}
function blobData(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error ?? Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}
function isLoopbackName(hostname: string) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1'
}
type Candidate = { url: string; label: string; hint: string }
// 服务器只为管理页注入本机检测到的地址：局域网 IPv4 与公网 IPv6。
function addressCandidates(): Candidate[] {
  const node = document.getElementById('galleryAddresses')
  if (!node) return []
  try {
    const data = JSON.parse(node.textContent || '') as { ipv4?: string[]; ipv6?: string[]; port?: number }
    const port = data.port || Number(location.port) || 80
    const list: Candidate[] = []
    for (const ip of data.ipv4 || [])
      list.push({
        url: 'http://' + ip + ':' + port,
        label: '局域网 ' + ip + ':' + port,
        hint: '同一 Wi-Fi 下的手机和电脑可以打开',
      })
    for (const ip of data.ipv6 || []) {
      const short = ip.length > 16 ? ip.slice(0, 9) + '…' + ip.slice(-4) : ip
      list.push({
        url: 'http://[' + ip + ']:' + port,
        label: '公网 IPv6 ' + short,
        hint: '手机流量等 IPv6 网络可直接打开，需放行 ' + port + ' 端口',
      })
    }
    return list
  } catch {
    return []
  }
}
// 在线模式直连当前站点；离线版优先用构建时的 GALLERY_SITE，其次是上次填写的服务器地址。
const configuredSite = mode ? location.origin : normalizeSite(__GALLERY_SITE__ || '') || readStored(SITE_KEY)
type Display = {
  photos: Entry[] | null
  version: string
  publishedAt?: string
  audio?: { file: string; name: string; type: string } | null
}
type Draft = {
  photos: Entry[]
  images: Map<string, Blob>
  motions?: Map<string, Blob>
  audio?: AudioTrack | null
}
const status = (message: string) => {
  el('publishStatus').textContent = message
}
const unavailable = (message: string) =>
  Object.assign(new Error(message), { name: 'GalleryUnavailable' })
function manifest(value: unknown): Display {
  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    typeof value.version !== 'string' ||
    !('photos' in value) ||
    !(value.photos === null || Array.isArray(value.photos))
  )
    throw Error('照片清单格式错误')
  return value as Display
}
async function current(): Promise<Display> {
  const r = await fetch('/api/gallery', { cache: 'no-store', signal: AbortSignal.timeout(9000) })
  if (!r.ok) throw Error()
  return manifest(await r.json())
}
async function initialGallery() {
  const pack = readOfflinePack()
  if (pack) return manifest(pack)
  // A single navigation carries the public list. Publishing still rechecks the latest version.
  const initial = document.getElementById('initialGallery')
  if (initial) {
    try {
      return manifest(JSON.parse(initial.textContent ?? ''))
    } catch {
      /* If the document was truncated, retry using the API. */
    }
  }
  return current()
}
async function send<T>(path: string, body: Blob | string): Promise<T> {
  const res = await fetch(path, {
    method: 'PUT',
    headers: { 'X-Gallery-Action': 'publish' },
    body,
  })
  if (res.status === 409) throw Error('线上内容刚刚有更新。请重新打开发布窗口确认。')
  if (res.status === 403 || res.redirected) throw Error('请刷新管理页，重新输入管理员口令登录。')
  if (!res.ok) throw Error('发布未完成，请检查图片大小和网络后重试。')
  return res.json()
}
async function encode(blob: Blob) {
  const canvas = await decode(blob)
  // 重新编码，不上传源文件、定位或相机信息。
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((data) => (data ? resolve(data) : reject(Error('图片转换失败'))), 'image/jpeg', 0.92),
  )
}
async function parallel<T>(items: T[], fn: (item: T, index: number) => Promise<void>) {
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(items.length, 5) }, async () => {
      while (cursor < items.length) {
        const i = cursor++
        await fn(items[i], i)
      }
    }),
  )
}
function capture(frames: PhotoFrame[]) {
  return frames.map(({ data, style, shape, pose }) => ({
    ...data,
    story: data.story ?? '',
    style,
    shape,
    placement: { ...pose },
  }))
}
function readOnly() {
  document.body.classList.add('visitor')
  const defs = el('guide').querySelectorAll('dt')
  for (const dt of defs) {
    if (['导入', '布展', '保存'].includes(dt.textContent ?? '')) {
      dt.nextElementSibling?.remove()
      dt.remove()
    } else if (dt.textContent === '看图' && dt.nextElementSibling) {
      dt.nextElementSibling.textContent =
        '点击相框看大图和故事，滚轮、双击或双指缩放，拖动查看细节。← → 翻页，Esc 返回。'
    }
  }
}

const dialogHTML = `<dialog id="shareDialog" aria-labelledby="shareTitle">
  <button class="round" id="closeShare" aria-label="关闭发布窗口">×</button>
  <h2 id="shareTitle">发布展厅</h2>
  <p id="shareSummary"></p>
  <div class="address" id="addressBox"><a target="_blank" rel="noopener" id="address"></a><button id="changeSite" hidden>更换</button><button id="copyLink">复制网址</button></div>
  <div class="address" id="siteSetup" hidden><input id="siteInput" type="url" inputmode="url" placeholder="http://你的服务器地址:8787" aria-label="展厅服务器地址" autocomplete="off" spellcheck="false"><button id="saveSite">连接</button></div>
  <div class="address" id="shareSetup" hidden><input id="shareInput" type="url" inputmode="url" placeholder="例如 https://xxxx.cpolar.top" aria-label="朋友能打开的网址" autocomplete="off" spellcheck="false"><button id="saveShare">保存</button></div>
  <div id="shareOptions" hidden></div>
  <div id="qrPanel" hidden><canvas id="qrCanvas" role="img" aria-label="访客展厅二维码"></canvas><div class="qrSide"><b>扫码打开访客展厅</b><span>微信扫一扫，或用手机相机扫描</span><button id="saveQr">保存二维码图片</button></div></div>
  <p id="shareHelp"></p>
  <p id="publishStatus" role="status" aria-live="polite"></p>
  <div id="shareActions"><button id="transferZip"></button><button id="commit"></button></div>
  <a id="signOut" href="/logout" hidden>退出管理登录</a>
  <input type="file" accept=".zip" id="transferFile" hidden>
</dialog>`

// 本地与网站各自使用独立的 IndexedDB。离线页面只有在主人点击后才向指定的管理页发送副本。
export class Exhibition {
  private base?: string
  private previews = new Map<string, Promise<Blob>>()
  private motionClips = new Map<string, Promise<Blob>>()
  constructor(private album: Album) {}
  picture(file: string) {
    const cached = this.previews.get(file)
    if (cached) return cached
    const packed = readOfflinePack()?.images[file]
    const request = packed
      ? Promise.resolve().then(() => packBlob(packed))
      : fetch('/api/images/' + encodeURIComponent(file), {
          signal: AbortSignal.timeout(18000),
        }).then(async (r) => {
          if (!r.ok) throw Error('无法读取照片')
          return r.blob()
        })
    this.previews.set(file, request)
    void request.catch(() => this.previews.delete(file))
    return request
  }
  // 动态照片的短视频：离线包内嵌数据，或在线展厅按需下载。
  motion(file: string) {
    const cached = this.motionClips.get(file)
    if (cached) return cached
    const packed = readOfflinePack()?.motions?.[file]
    const request = packed
      ? Promise.resolve().then(() => packBlob(packed.data, packed.type || 'video/mp4'))
      : fetch('/api/motion/' + encodeURIComponent(file), {
          signal: AbortSignal.timeout(60000),
        }).then(async (r) => {
          if (!r.ok) throw Error('无法读取动态照片')
          return r.blob()
        })
    this.motionClips.set(file, request)
    void request.catch(() => this.motionClips.delete(file))
    return request
  }
  private offline = false
  private incomplete = false
  private remoteAudio?: { file: string; name: string; type: string } | null
  private offlineAudioUrl?: string

  // 当前展厅的背景音乐来源：离线导出的内嵌音频、已发布网站的音乐，或本机草稿里的音频。
  async music(): Promise<{ src: string; name: string } | undefined> {
    const pack = readOfflinePack()
    if (pack?.audio) {
      if (!this.offlineAudioUrl)
        this.offlineAudioUrl = URL.createObjectURL(
          packBlob(pack.audio.data, pack.audio.type || 'audio/mpeg'),
        )
      return { src: this.offlineAudioUrl, name: pack.audio.name || '背景音乐' }
    }
    if (visitor) {
      const audio = this.remoteAudio
      if (!audio) return undefined
      return { src: '/api/audio/' + encodeURIComponent(audio.file), name: audio.name }
    }
    const track = await this.album.audio()
    if (!track) return undefined
    return { src: URL.createObjectURL(track.blob), name: track.name }
  }

  async load(defaults: Entry[]) {
    this.initial = defaults.map((p) => ({ ...p }))
    if (!mode) return this.album.load(defaults)
    if (visitor) readOnly()
    else {
      const existing = await this.album.load(defaults)
      this.base = this.album.draftVersion
      if (this.album.hasDraft) return existing
    }

    let live: Display
    try {
      live = await initialGallery()
    } catch {
      if (visitor) throw unavailable('暂时无法读取展厅，请重新连接后再试。')
      // No known baseline: a preview must never replace the published album.
      this.offline = true
      this.album.useMemory(new Map())
      return defaults
    }

    if (visitor) {
      this.remoteAudio = live.audio ?? null
      const list = live.photos ?? defaults
      void parallel(
        list.filter((p) => !p.demo),
        async (p) => {
          await this.picture(p.file).catch(() => {})
        },
      )
      return list
    }

    this.base = live.version
    if (live.photos === null) {
      try {
        await this.album.markVersion(live.version)
      } catch {
        this.album.useMemory(new Map())
      }
      return defaults
    }

    const images = new Map<string, Blob>()
    const motions = new Map<string, Blob>()
    const published = live.photos
    const photos = published.map((p, i) =>
      p.demo
        ? p
        : {
            ...p,
            local: true,
            order: i,
            id: crypto.randomUUID(),
            file: two(p.month) + '-' + (i + 1) + '.jpg',
          },
    )
    await parallel(photos, async (p, i) => {
      if (p.demo) return
      try {
        images.set(p.id, await this.picture(published[i].file))
      } catch {
        this.incomplete = true
      }
      if (p.motion && published[i].motion) {
        try {
          motions.set(p.id, await this.motion(published[i].motion.file))
        } catch {
          this.incomplete = true
        }
      }
    })
    let publishedAudio: AudioTrack | null = null
    if (live.audio) {
      try {
        const r = await fetch('/api/audio/' + encodeURIComponent(live.audio.file), {
          signal: AbortSignal.timeout(20000),
        })
        if (r.ok)
          publishedAudio = { blob: await r.blob(), name: live.audio.name, type: live.audio.type }
      } catch {
        /* 音乐缺失不影响照片加载 */
      }
    }
    this.previews.clear()
    this.motionClips.clear()
    // Show every available photo even if one download or the local cache transaction fails.
    if (this.album.persistent && !this.incomplete) {
      try {
        await this.album.replace(defaults, photos, images, live.version, true, publishedAudio, motions)
        return photos
      } catch {
        // Keep the server copy in memory. Do not erase a draft on a failed write.
      }
    }
    this.album.useMemory(images, motions)
    return photos
  }

  bind(
    frames: () => PhotoFrame[],
    original: (d: Entry) => Promise<Blob> | Blob,
    stop: () => void,
    failed: number,
    motionOf: (d: Entry) => Promise<Blob>,
  ) {
    if (online && (!this.album.persistent || failed)) {
      const warning = document.createElement('div')
      warning.id = 'draftAlert'
      warning.className = 'dark'
      warning.setAttribute('role', 'status')
      const message = document.createElement('span')
      message.textContent = this.offline
        ? '未能读取线上展厅。当前仅预览示例，已暂停发布。'
        : failed || this.incomplete
          ? '部分照片未载入。已暂停发布，请先备份修改。'
          : '浏览器暂时无法保存草稿。关闭前请发布或打包备份。'
      const action = document.createElement('button')
      action.textContent = this.offline ? '重新加载' : '打包备份'
      action.onclick = () => {
        if (this.offline) location.reload()
        else
          void this.album.download(frames(), true).catch(() => {
            message.textContent = '打包失败，请检查浏览器存储权限。'
          })
      }
      const dismiss = document.createElement('button')
      dismiss.textContent = '×'
      dismiss.setAttribute('aria-label', '关闭提示')
      dismiss.onclick = () => warning.remove()
      warning.append(message, action, dismiss)
      el('hud').append(warning)
    }
    if (visitor) return
    el('hud').insertAdjacentHTML('beforeend', dialogHTML)
    const dialog = el<HTMLDialogElement>('shareDialog')
    const show = el<HTMLButtonElement>('publishSite')
    const commit = el<HTMLButtonElement>('commit')
    const backup = el<HTMLButtonElement>('transferZip')
    const file = el<HTMLInputElement>('transferFile')
    const close = el<HTMLButtonElement>('closeShare')
    const link = el<HTMLAnchorElement>('address')
    const copy = el<HTMLButtonElement>('copyLink')
    const addressBox = el('addressBox')
    const siteSetup = el('siteSetup')
    const siteInput = el<HTMLInputElement>('siteInput')
    const saveSite = el<HTMLButtonElement>('saveSite')
    const changeSite = el<HTMLButtonElement>('changeSite')
    const signOut = el<HTMLAnchorElement>('signOut')
    const shareSetup = el('shareSetup')
    const shareInput = el<HTMLInputElement>('shareInput')
    const saveShare = el<HTMLButtonElement>('saveShare')
    const shareOptions = el('shareOptions')
    const qrPanel = el('qrPanel')
    const qrCanvas = el<HTMLCanvasElement>('qrCanvas')
    const saveQr = el<HTMLButtonElement>('saveQr')
    let site = configuredSite
    // 朋友访问用的地址：离线版跟随服务器地址；在线版用当前域名；本机 localhost 打开时可单独填写公网/穿透地址。
    let shareSite = online ? (isLoopbackName(location.hostname) ? readStored(SHARE_KEY) : site) : site
    const shareCandidates = online ? addressCandidates() : []
    el('share').hidden = false
    show.hidden = false
    signOut.hidden = !online
    const renderShareOptions = (visible: boolean) => {
      shareOptions.hidden = !visible || !shareCandidates.length
    }
    const helpText = () => {
      const publish = online
        ? '将用当前展厅替换访客看到的版本。只上传墙上的照片、日期、标题、故事和排版。照片最长边为 1600 像素，移除拍摄定位。'
        : site
          ? '用管理员口令登录管理页，核对后点「确认发布」。若浏览器阻止传送，可先打包，再到管理页载入离线备份。'
          : '先填写你部署的年度回忆服务器地址（例如 http://192.168.x.x:8787），再用管理员口令登录管理页发布。'
      return online && !shareSite
        ? '当前是用本机地址打开的，朋友打不开 localhost。请填写朋友能访问的网址（内网穿透地址、域名或局域网 IP），用来生成分享链接和二维码。' +
            publish
        : publish
    }
    const drawQr = (text: string) => {
      const qr = qrcode(0, 'M')
      qr.addData(text)
      qr.make()
      const count = qr.getModuleCount()
      const quiet = 4
      const cell = Math.max(4, Math.floor(440 / (count + quiet * 2)))
      const size = (count + quiet * 2) * cell
      qrCanvas.width = qrCanvas.height = size
      qrCanvas.dataset.url = text
      const context = qrCanvas.getContext('2d')
      if (!context) return
      context.fillStyle = '#fffbf2'
      context.fillRect(0, 0, size, size)
      context.fillStyle = '#3c3027'
      for (let row = 0; row < count; row++)
        for (let column = 0; column < count; column++)
          if (qr.isDark(row, column))
            context.fillRect((column + quiet) * cell, (row + quiet) * cell, cell, cell)
    }
    const paintSite = () => {
      link.href = shareSite ? shareSite + '/' : '#'
      link.textContent = shareSite.replace(/^https?:\/\//, '')
      addressBox.hidden = !shareSite
      qrPanel.hidden = !shareSite
      siteSetup.hidden = online || Boolean(site)
      shareSetup.hidden = !online || Boolean(shareSite)
      changeSite.hidden = online ? !isLoopbackName(location.hostname) || !shareSite : !site
      renderShareOptions(online && !shareSite)
      el('shareHelp').textContent = helpText()
      if (shareSite) drawQr(shareSite + '/')
    }
    const saveStored = (key: string, value: string) => {
      try {
        localStorage.setItem(key, value)
      } catch {
        // 隐私模式下只保留在本次页面。
      }
    }
    const connectSite = () => {
      const value = normalizeSite(siteInput.value)
      if (!value) {
        status('请输入以 http:// 或 https:// 开头的完整地址，例如 http://192.168.x.x:8787')
        return
      }
      site = shareSite = value
      saveStored(SITE_KEY, site)
      paintSite()
      status('已连接 ' + site.replace(/^https?:\/\//, '') + '，点「前往管理页」继续。')
    }
    const connectShare = () => {
      const value = normalizeSite(shareInput.value)
      if (!value) {
        status('请输入以 http:// 或 https:// 开头的完整地址，例如 https://xxxx.cpolar.top')
        return
      }
      shareSite = value
      saveStored(SHARE_KEY, shareSite)
      paintSite()
      status('分享地址已保存为 ' + shareSite.replace(/^https?:\/\//, '') + '，朋友扫二维码或打开链接即可参观。')
    }
    if (shareCandidates.length) {
      const hint = document.createElement('p')
      hint.className = 'chipsHint'
      hint.textContent = '点一下直接生成链接和二维码：'
      const chips = document.createElement('div')
      chips.className = 'chips'
      for (const candidate of shareCandidates) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = candidate.label
        button.title = candidate.url + ' — ' + candidate.hint
        button.dataset.url = candidate.url
        button.onclick = () => {
          shareInput.value = candidate.url
          connectShare()
        }
        chips.append(button)
      }
      shareOptions.append(hint, chips)
    }
    saveSite.onclick = connectSite
    saveShare.onclick = connectShare
    for (const [input, connect] of [
      [siteInput, connectSite],
      [shareInput, connectShare],
    ] as const)
      input.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          connect()
        }
      }
    changeSite.onclick = () => {
      if (online) {
        shareInput.value = shareSite
        shareSetup.hidden = false
        renderShareOptions(true)
        shareInput.focus()
      } else {
        siteInput.value = site
        siteSetup.hidden = false
        siteInput.focus()
      }
    }
    saveQr.onclick = () => {
      qrCanvas.toBlob((blob) => {
        if (!blob) return
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = '年度回忆-二维码.png'
        a.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      }, 'image/png')
    }
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(link.href)
        copy.textContent = '已复制'
      } catch {
        window.prompt('复制访客网址', link.href)
      }
    }
    let busy = false,
      expected = '',
      transfer: Draft | undefined,
      popup: Window | null = null
    const lock = (on: boolean) => {
      busy = on
      commit.disabled = close.disabled = backup.disabled = on
    }
    close.onclick = () => dialog.close()
    dialog.oncancel = (e) => {
      if (busy) e.preventDefault()
    }
    dialog.onclose = () => {
      popup = null
      transfer = undefined
    }
    function count(photos: Entry[]) {
      const demos = photos.filter((p) => p.demo).length
      const moving = photos.filter((p) => p.motion).length
      el('shareSummary').textContent =
        '共 ' +
        photos.length +
        ' 张' +
        (moving ? '（含 ' + moving + ' 张动态照片）' : '') +
        (demos ? '，含 ' + demos + ' 张示例' : '') +
        ' · 知道网址的人都能查看'
    }
    const open = async () => {
      if (el<HTMLButtonElement>('quickImport').disabled) return
      stop()
      copy.textContent = '复制网址'
      count(frames().map((f) => f.data))
      status('')
      commit.hidden = false
      commit.textContent = online ? '确认发布' : '前往管理页'
      backup.textContent = online ? '载入离线备份' : '打包备份'
      el('shareTitle').textContent = online ? '发布展厅' : '把离线展厅带到网上'
      paintSite()
      if (!dialog.open) dialog.showModal()
      if (!mode && !site) siteInput.focus()
      else if (online && !shareSite) shareInput.focus()
      if (online) {
        lock(true)
        try {
          const live = await current()
          expected = live.version
          if (this.base !== expected) {
            commit.textContent = '覆盖线上版本'
            status('其他页面已更新展厅。请先打开上方网址核对，确认后会用本机草稿覆盖它。')
          } else if (live.publishedAt)
            status('上次发布于 ' + new Date(live.publishedAt).toLocaleString('zh-CN'))
          else status('首次发布前，访客看到的是示例展厅。')
        } catch {
          status('无法连接网站，请稍后重试。')
          commit.hidden = true
        } finally {
          lock(false)
        }
      }
      if (this.offline) {
        status('请先重新加载完整展厅，再发布修改。')
        commit.hidden = true
      }
      if ((failed || this.incomplete) && !transfer) {
        status('部分照片加载失败，请修复后再发布，避免丢失内容。')
        commit.hidden = true
      }
    }
    show.onclick = () => void open()
    const offer = async(draft: Draft) => {
      if (!dialog.open) await open()
      if (!this.album.persistent) {
        status('当前浏览器不能保存草稿。请在可用本机存储的浏览器载入备份，或通过「一键导入」临时添加。')
        return
      }
      count(draft.photos)
      transfer = draft
      el('shareTitle').textContent = '载入离线展厅'
      el('shareHelp').textContent =
        '载入后会替换管理页在本浏览器的草稿。请先备份需要保留的内容。核对展厅后再点击「发布」，访客才能看到。'
      status('尚未上传到网站。')
      commit.hidden = false
      commit.textContent = '替换草稿并查看'
    }
    backup.onclick = async () => {
      if (online) return file.click()
      try {
        await this.album.download(frames(), true)
      } catch {
        status('无法打包，请检查存储空间。')
      }
    }
    file.onchange = async () => {
      const zip = file.files?.[0]
      if (!zip) return
      file.value = ''
      lock(true)
      try {
        const { items, failed, audio } = await readBatch([zip], new Map(this.defaults().map((d) => [d.id, d])))
        if (failed || !items.length) throw Error()
        const images = new Map<string, Blob>()
        const motions = new Map<string, Blob>()
        for (const item of items) {
          if (item.file) images.set(item.data.id, item.file)
          if (item.motion && item.data.motion) motions.set(item.data.id, item.motion)
        }
        await offer({ photos: items.map((i) => i.data), images, motions, audio: audio ?? null })
      } catch {
        status('备份不完整，请重新打包上传。')
      } finally {
        lock(false)
      }
    }
    if (online && location.search.includes('transfer=1')) {
      const from: Window | null = window.opener
      history.replaceState(null, '', '/edit')
      void open().then(() => {
        if (!from) {
          status('浏览器未连接离线页面，请点击「载入离线备份」。')
          return
        }
        status('等待离线页面传送。若没有响应，请点击「载入离线备份」。')
        window.addEventListener('message', (e: MessageEvent<unknown>) => {
          if (e.source !== from || e.origin !== 'null' || !dialog.open || busy || transfer) return
          const incoming = e.data as Partial<Draft>
          if (!incoming || !Array.isArray(incoming.photos) || !(incoming.images instanceof Map)) return
          const images = new Map<string, Blob>()
          const motions = new Map<string, Blob>()
          const incomingMotions = incoming.motions instanceof Map ? incoming.motions : undefined
          const photos: Entry[] = []
          for (const raw of incoming.photos) {
            const entry = parseRecord(raw)
            if (!entry || !entry.placement || (!entry.local && !entry.demo)) return
            const image: unknown = incoming.images.get(entry.id)
            if (!entry.demo) {
              if (!(image instanceof Blob)) return
              images.set(entry.id, image)
              if (entry.motion) {
                const clip: unknown = incomingMotions?.get(entry.id)
                if (!(clip instanceof Blob)) return
                motions.set(entry.id, clip)
              }
            }
            photos.push(entry)
          }
          let audio: AudioTrack | null = null
          const rawAudio: unknown = incoming.audio
          if (rawAudio && typeof rawAudio === 'object') {
            const candidate = rawAudio as { blob?: unknown; name?: unknown; type?: unknown }
            if (!(candidate.blob instanceof Blob)) return
            audio = {
              blob: candidate.blob,
              name: typeof candidate.name === 'string' && candidate.name ? candidate.name.slice(0, 80) : '未命名音乐',
              type: typeof candidate.type === 'string' ? candidate.type : '',
            }
          }
          void offer({ photos, images, motions, audio })
        })
        from.postMessage('gallery:ready', '*')
      })
    }
    if (!mode && location.protocol === 'file:')
      window.addEventListener('message', async (e: MessageEvent<unknown>) => {
        if (
          e.origin !== site ||
          !popup ||
          e.source !== popup ||
          e.data !== 'gallery:ready' ||
          !dialog.open
        )
          return
        const destination = popup
        lock(true)
        try {
          status('正在向管理页传送本地副本…')
          const photos = capture(frames())
          const images = new Map<string, Blob>()
          const motions = new Map<string, Blob>()
          for (const p of photos)
            if (!p.demo) {
              images.set(p.id, await encode(await original(p)))
              p.local = true
              p.file = two(p.month) + '-' + crypto.randomUUID() + '.jpg'
              if (p.motion) {
                const clip = await motionOf(p)
                const type = p.motion.type
                p.motion = {
                  file: 'motion-' + crypto.randomUUID() + '.' + motionExt(type, p.motion.file),
                  type,
                }
                motions.set(p.id, clip)
              }
            }
          const audio = (await this.album.audio()) ?? null
          destination.postMessage({ photos, images, motions, audio }, site)
          status('已传送。请在管理页核对后发布。')
        } catch {
          status('传送失败，请改用打包备份。')
        } finally {
          lock(false)
        }
      })
    commit.onclick = async () => {
      if (!online) {
        if (!site) {
          paintSite()
          siteInput.focus()
          status('请先填写并连接你的年度回忆服务器地址。')
          return
        }
        popup = window.open(
          site + '/edit' + (location.protocol === 'file:' ? '?transfer=1' : ''),
          '_blank',
        )
        status(
          popup
            ? location.protocol === 'file:'
              ? '请在管理页输入管理员口令登录，并保持本页打开等待接收。'
              : '请用管理页「发布」中的「载入离线备份」恢复 ZIP。'
            : '浏览器阻止了新窗口，请允许弹窗后重试，或先打包备份再到管理页载入。',
        )
        return
      }
      lock(true)
      try {
        if (transfer) {
          await this.album.replace(
            this.defaults(),
            transfer.photos,
            transfer.images,
            expected,
            false,
            transfer.audio ?? null,
            transfer.motions ?? new Map(),
          )
          localStorage.removeItem('annual-memories.hide-examples')
          location.replace('/edit')
          return
        }
        const list = capture(frames())
        let done = 0
        const real = list.filter((p) => !p.demo)
        status('正在准备展厅…')
        await parallel(real, async (p) => {
          const bytes = await encode(await original(p))
          p.file = (await send<{ file: string }>('/api/image', bytes)).file
          if (p.motion) {
            const uploaded = await send<{ file: string; type: string }>('/api/motion', await motionOf(p))
            p.motion = { file: uploaded.file, type: uploaded.type || p.motion.type }
          }
          status('正在上传 ' + ++done + ' / ' + real.length)
        })
        const photos = list.map(
          ({ month, caption, story, date, shape, style, demo, ratio, file, placement, motion }) => ({
            month,
            caption,
            story,
            date,
            shape,
            style,
            demo,
            ratio,
            file,
            placement,
            motion: motion ? { file: motion.file, type: motion.type } : undefined,
          }),
        )
        const track = await this.album.audio()
        let audio: { file: string; name: string; type: string } | null = null
        if (track) {
          status('正在上传音乐…')
          const uploaded = await send<{ file: string; type: string }>('/api/audio', track.blob)
          audio = {
            file: uploaded.file,
            name: track.name || '背景音乐',
            type: uploaded.type || track.type,
          }
        }
        const result = await send<Display>(
          '/api/gallery',
          JSON.stringify({ version: expected, photos, audio }),
        )
        this.base = result.version
        await this.album.markVersion(result.version).catch(() => {})
        el('shareTitle').textContent = '展厅已发布'
        commit.hidden = true
        status('复制上方网址发给朋友。已打开的访客页刷新后即可看到更新。')
      } catch (e) {
        status(
          e instanceof Error && !(e instanceof TypeError) ? e.message : '网络连接失败，请稍后重新发布。',
        )
      } finally {
        lock(false)
      }
    }
  }
  private defaults() {
    return this.initial
  }
  private initial: Entry[] = []
}

// 把当前展厅连同照片、故事、动态视频与背景音乐打包成单个离线 HTML：不依赖服务器、域名或网络，发给朋友双击即可参观。
export async function buildOfflineGallery(
  frames: PhotoFrame[],
  original: (d: Entry) => Promise<Blob> | Blob,
  progress?: (done: number, total: number) => void,
  audio?: AudioTrack | null,
  motionOf?: (d: Entry) => Promise<Blob> | Blob,
) {
  const bundle = [...document.querySelectorAll('script[type="module"]')].find(
    (node) => !node.getAttribute('src') && (node.textContent || '').length > 50000,
  )
  if (!bundle)
    throw Error('当前是开发模式页面，请先运行 npm run build，再在 dist/index.html 或管理页里导出离线展厅')
  const styles = [...document.querySelectorAll('style')]
    .map((node) => node.textContent || '')
    .join('\n')
  const manifest: Entry[] = frames.map(({ data, style, shape, pose }, i) => {
    const entry: Entry = {
      id: data.demo ? 'art:' + data.month + ':' + data.demo : 'print:' + i,
      month: data.month,
      caption: data.caption,
      story: data.story ?? '',
      date: data.date,
      shape,
      style,
      demo: data.demo,
      ratio: shape === 'custom' ? data.ratio : undefined,
      file: data.demo ? '' : 'photo-' + i + '.jpg',
      placement: { x: pose.x, y: pose.y, rotation: pose.rotation, width: pose.width },
    }
    if (data.motion && !data.demo) {
      const type = data.motion.type || 'video/mp4'
      entry.motion = { file: 'motion-' + i + '.' + motionExt(type, data.motion.file), type }
    }
    return entry
  })
  const images: Record<string, string> = {}
  const motions: Record<string, { type: string; data: string }> = {}
  const real = frames
    .map((frame, i) => ({ frame, entry: manifest[i] }))
    .filter(({ frame }) => !frame.data.demo)
  let done = 0
  progress?.(0, real.length)
  await parallel(real, async ({ frame, entry }) => {
    const blob = await encode(await original(frame.data))
    images[entry.file] = await blobData(blob)
    if (entry.motion) {
      if (!motionOf || !frame.data.motion) throw Error('读取动态照片失败，无法生成离线展厅')
      const clip = await motionOf(frame.data)
      motions[entry.motion.file] = { type: entry.motion.type, data: await blobData(clip) }
    }
    progress?.(++done, real.length)
  })
  const safe = JSON.stringify({
    version: 'offline',
    photos: manifest,
    images,
    motions,
    audio: audio
      ? { name: audio.name || '背景音乐', type: audio.type || 'audio/mpeg', data: await blobData(audio.blob) }
      : null,
  })
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
  const html = `<!doctype html>
<html lang="zh-CN" data-gallery="view">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#30231c">
<link rel="icon" href="data:,">
<title>年度回忆 · 离线展厅</title>
<style>${styles}</style>
</head>
<body>
<canvas id="scene" tabindex="0" aria-label="年度回忆三维展厅，拖动环顾，点按照片查看"></canvas>
<div class="vignette"></div>
<div id="hud"></div>
<div id="loading"><span>年度回忆</span><progress max="100" value="1"></progress><small>正在布展</small></div>
<script>
  ;(() => {
    const year = new Date().getFullYear()
    document.title = year + '年度回忆 · 离线展厅'
    document.querySelector('#loading span').textContent = year + '年度回忆'
  })()
</script>
<script type="application/json" id="galleryOffline">${safe}</script>
<script type="module">${bundle.textContent || ''}</script>
</body>
</html>`
  return new Blob([html], { type: 'text/html' })
}
