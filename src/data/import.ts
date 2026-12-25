import { strFromU8, unzipSync } from 'fflate'
import {
  MAX_EDGE,
  two,
  type Entry,
  type Motion,
  type Placement,
  type FrameShape,
} from './photos'

export const imagePattern = /\.(jpe?g|png|webp|avif|bmp|gif|heic|heif)$/i
export const videoPattern = /\.(mp4|mov|m4v|webm|mkv|3gp)$/i
const motionPattern = /\.(mp4|mov|m4v|webm|mkv|3gp)$/i
const MOTION_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/3gpp',
]
const MOTION_MAX = 200 * 1024 * 1024
const VIDEO_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'iso8',
  'iso9',
  'mp41',
  'mp42',
  'avc1',
  'hvc1',
  'hev1',
  'dash',
  'mmp4',
  'MSNV',
  'NDAS',
  'M4V ',
  'f4v ',
  'qt  ',
])
export interface ImportItem {
  data: Entry
  // 存入相册的静态图：原图、去除了内嵌视频的 JPEG，或视频首帧封面。
  file?: Blob
  // 动态照片的短视频，保存在独立的 motion 键下。
  motion?: Blob
}
const calendar = (y: number, m: number, d: number) => {
  const date = new Date(y, m - 1, d)
  if (
    y < 1900 ||
    y > 9999 ||
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  )
    return
  return [y, two(m), two(d)].join('-')
}

// 只读取 JPEG APP1 中拍摄时间相关的 TIFF 字段。原图和位置数据都不离开本机。
async function captured(file: File): Promise<string | undefined> {
  if (!/\.jpe?g$/i.test(file.name)) return
  try {
    const buf = await file.slice(0, 256 * 1024).arrayBuffer()
    const v = new DataView(buf)
    if (v.getUint16(0) !== 0xffd8) return
    for (let p = 2; p + 10 < buf.byteLength; ) {
      const tag = v.getUint16(p),
        length = v.getUint16(p + 2)
      if (tag === 0xffda || tag === 0xffd9 || length < 2) break
      if (tag === 0xffe1 && v.getUint32(p + 4) === 0x45786966 && v.getUint16(p + 8) === 0) {
        const t = p + 10,
          end = Math.min(p + length + 2, buf.byteLength),
          le = v.getUint16(t) === 0x4949
        const u16 = (o: number) => v.getUint16(o, le),
          u32 = (o: number) => v.getUint32(o, le)
        if (u16(t + 2) !== 42) return
        const root = t + u32(t + 4)
        function offset(dir: number, key: number) {
          if (dir < t || dir + 2 > end) return
          const count = u16(dir)
          for (let i = 0; i < count; i++) {
            const a = dir + 2 + i * 12
            if (a + 12 > end) break
            if (u16(a) === key) return t + u32(a + 8)
          }
        }
        const exif = offset(root, 0x8769)
        for (const off of [
          exif && offset(exif, 0x9003),
          exif && offset(exif, 0x9004),
          offset(root, 0x132),
        ]) {
          if (!off || off + 10 > end) continue
          const s = new TextDecoder().decode(new Uint8Array(buf, off, 10))
          const m = /^(\d{4}):(\d\d):(\d\d)$/.exec(s)
          if (m) return calendar(+m[1], +m[2], +m[3])
        }
      }
      p += length + 2
    }
  } catch {
    /* 损坏的 EXIF 不影响图片本身的解码 */
  }
}

export async function metadata(file: File, target?: number): Promise<Entry> {
  const safe = file.name.replace(/[\\/:*?"<>|]/g, '-')
  const named = /^(0[1-9]|1[0-2])-/.exec(safe)
  const ymd = /(?:^|\D)((?:19|20)\d\d)[-_.]?([01]\d)[-_.]?([0-3]\d)/.exec(safe)
  const last = new Date(file.lastModified)
  const taken = (await captured(file)) || (ymd && calendar(+ymd[1], +ymd[2], +ymd[3]))
  const stamp = calendar(last.getFullYear(), last.getMonth() + 1, last.getDate()) || ''
  const month = target || Number(named?.[1]) || Number((taken || stamp).slice(5, 7)) || 1
  // 文件修改时间与指定月份矛盾时，只显示用户选定的月份。
  const date = taken || (Number(stamp.slice(5, 7)) === month ? stamp : two(month) + ' 月')
  const id = crypto.randomUUID()
  const label = named ? safe.slice(3) : safe
  return {
    id,
    month,
    date,
    caption: label.replace(/\.[^.]+$/, ''),
    file: two(month) + '-' + id.slice(0, 8) + '-' + label,
    local: true,
    style: 'white',
    order: Date.now(),
  }
}

function videoType(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'webm') return 'video/webm'
  if (ext === 'mov') return 'video/quicktime'
  if (ext === 'mkv') return 'video/x-matroska'
  if (ext === '3gp') return 'video/3gpp'
  return 'video/mp4'
}
function motionName(id: string, type: string) {
  const ext =
    type === 'video/webm'
      ? 'webm'
      : type === 'video/quicktime'
        ? 'mov'
        : type === 'video/x-matroska'
          ? 'mkv'
          : type === 'video/3gpp'
            ? '3gp'
            : 'mp4'
  return 'motion-' + id.slice(0, 8) + '.' + ext
}

// 手机动态照片（安卓 Motion Photo 等）把 MP4 追加在 JPEG 的结束标记之后。
// 在字节流里寻找 ISO BMFF 的 ftyp 盒，找到就把视频拆出来，同时保留纯 JPEG 作为静帧。
function embeddedVideo(bytes: Uint8Array): { start: number; type: string } | undefined {
  if (bytes.length < 8192 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return
  const limit = bytes.length - 16
  let i = bytes.indexOf(0x66, 1024)
  while (i !== -1 && i < limit) {
    if (bytes[i + 1] === 0x74 && bytes[i + 2] === 0x79 && bytes[i + 3] === 0x70) {
      const start = i - 4
      const size =
        ((bytes[start] << 24) | (bytes[start + 1] << 16) | (bytes[start + 2] << 8) | bytes[start + 3]) >>>
        0
      const brand = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7])
      if (
        size >= 12 &&
        size <= 2048 &&
        VIDEO_BRANDS.has(brand) &&
        bytes.length - start > 4096
      )
        return { start, type: brand === 'qt  ' ? 'video/quicktime' : 'video/mp4' }
    }
    i = bytes.indexOf(0x66, i + 1)
  }
}

// 用一段视频的第 0.1 秒左右作为静态封面（独立短视频与无法解码的 HEIC 实况照片都会用到）。
async function videoPoster(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob)
  const video = document.createElement('video')
  video.preload = 'auto'
  video.muted = true
  video.playsInline = true
  video.src = url
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => finish(Error('读取视频超时，文件可能过大或已损坏')), 20000)
      const finish = (error?: Error) => {
        window.clearTimeout(timer)
        video.onloadeddata = null
        video.onerror = null
        if (error) reject(error)
        else resolve()
      }
      video.onloadeddata = () => finish()
      video.onerror = () =>
        finish(Error('浏览器无法解码这段视频，建议转换成 H.264 的 MP4 后再试'))
      video.load()
    })
    if (!video.videoWidth || !video.videoHeight) {
      // 部分文件要等解码器开始工作后才报告画面尺寸，静音试播片刻再判断。
      try {
        await video.play()
      } catch {
        /* 忽略：再检查一次尺寸后给出提示 */
      }
      const deadline = performance.now() + 1500
      while ((!video.videoWidth || !video.videoHeight) && performance.now() < deadline)
        await new Promise((done) => setTimeout(done, 80))
      video.pause()
      if (!video.videoWidth || !video.videoHeight)
        throw Error('浏览器无法解码这段视频，建议转换成 H.264 的 MP4 后再试')
    }
    const duration = Number.isFinite(video.duration) ? video.duration : 0
    if (duration > 0.25) {
      const target = Math.min(0.12, duration / 4)
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 1500)
        video.addEventListener(
          'seeked',
          () => {
            window.clearTimeout(timer)
            resolve()
          },
          { once: true },
        )
        try {
          video.currentTime = target
        } catch {
          window.clearTimeout(timer)
          resolve()
        }
      })
    }
    if (!video.videoWidth || !video.videoHeight) throw Error('这段视频没有可用的画面')
    const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = '#fffaf1'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (data) => (data ? resolve(data) : reject(Error('无法生成视频封面'))),
        'image/jpeg',
        0.9,
      ),
    )
  } finally {
    video.pause()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

function position(o: unknown): Placement | undefined {
  if (!o || typeof o !== 'object' || !('x' in o && 'y' in o && 'width' in o && 'rotation' in o)) return
  const { x, y, width, rotation } = o
  if (
    typeof x === 'number' &&
    typeof y === 'number' &&
    typeof width === 'number' &&
    typeof rotation === 'number' &&
    [x, y, width, rotation].every(Number.isFinite) &&
    width > 0 &&
    width <= 1.6
  )
    return { x, y, width, rotation }
}
function parseMotion(value: unknown): Motion | undefined {
  if (!value || typeof value !== 'object') return
  const motion = value as Record<string, unknown>
  if (
    typeof motion.file !== 'string' ||
    !motion.file ||
    motion.file.length > 512 ||
    /[\\/:*?"<>|]/.test(motion.file) ||
    !motionPattern.test(motion.file)
  )
    return
  if (typeof motion.type !== 'string' || !MOTION_TYPES.includes(motion.type)) return
  return { file: motion.file, type: motion.type }
}
const shapes: FrameShape[] = [
  'natural',
  'square',
  'portrait',
  'landscape',
  'round',
  'arch',
  'heart',
  'custom',
]
export function parseRecord(value: unknown): Entry | undefined {
  if (!value || typeof value !== 'object') return
  const p = value as Record<string, unknown>
  if (
    typeof p.id !== 'string' ||
    !p.id ||
    p.id.length > 512 ||
    typeof p.file !== 'string' ||
    /[\\/:*?"<>|]/.test(p.file) ||
    typeof p.month !== 'number' ||
    p.month < 1 ||
    p.month > 12 ||
    !Number.isInteger(p.month)
  )
    return
  const data: Entry = {
    id: p.id,
    month: p.month,
    file: p.file,
    caption: typeof p.caption === 'string' ? p.caption.slice(0, 300) : '',
    story: typeof p.story === 'string' ? p.story.slice(0, 50000) : '',
    date: typeof p.date === 'string' ? p.date.slice(0, 40) : '',
    placement: position(p.placement),
  }
  if (typeof p.ratio === 'number' && p.ratio >= 0.25 && p.ratio <= 4) data.ratio = p.ratio
  if (shapes.includes(p.shape as FrameShape)) data.shape = p.shape as FrameShape
  if (p.style === 'white' || p.style === 'wood' || p.style === 'instant') data.style = p.style
  if (typeof p.order === 'number' && Number.isFinite(p.order)) data.order = p.order
  if (p.local === true && imagePattern.test(p.file)) data.local = true
  if (typeof p.demo === 'number' && Number.isInteger(p.demo) && p.demo >= 1 && p.demo <= 12 && !p.file)
    data.demo = p.demo
  const motion = parseMotion(p.motion)
  if (motion) data.motion = motion
  return data
}

// 兼容第一版导出的 ZIP / JSON。仅匹配清单里的文件名，不把路径写入文件系统。
export async function readBatch(
  files: File[],
  existing: Map<string, Entry>,
  target?: number,
) {
  const pictures = new Map<string, File[]>(),
    videos: File[] = [],
    zipMotions = new Map<string, File>(),
    configs: string[] = []
  const items: ImportItem[] = []
  const problems: string[] = []
  let failed = 0
  let audioFile: File | undefined
  let audioMeta: { name?: string; type?: string } | undefined
  function queue(file: File) {
    const list = pictures.get(file.name) ?? []
    list.push(file)
    pictures.set(file.name, list)
  }
  for (const file of files) {
    try {
      if (imagePattern.test(file.name)) queue(file)
      else if (videoPattern.test(file.name)) {
        if (file.size > MOTION_MAX) {
          failed++
          problems.push(file.name + '：视频超过 200 MB')
        } else videos.push(file)
      } else if (!target && /\.json$/i.test(file.name)) configs.push(await file.text())
      else if (!target && /\.zip$/i.test(file.name)) {
        let bytes = 0
        const content = unzipSync(new Uint8Array(await file.arrayBuffer()), {
          filter: (f) => {
            if (
              !/^(?:gallery\.json|audio\/track\.[a-z0-9]{2,5}|motion\/[^/\\]+\.(mp4|mov|m4v|webm|mkv|3gp)|(?:photos\/)?[^/\\]+\.(jpe?g|png|webp|avif|bmp|gif))$/i.test(
                f.name,
              )
            )
              return false
            bytes += f.originalSize
            if (bytes > 512 * 1024 * 1024) throw Error('照片包过大')
            return true
          },
        })
        if (!Object.keys(content).length) failed++
        for (const [path, raw] of Object.entries(content)) {
          if (path === 'gallery.json') configs.push(strFromU8(raw))
          else if (/^audio\//i.test(path))
            audioFile = new File([new Uint8Array(raw)], path.split('/').pop()!, {
              lastModified: file.lastModified,
            })
          else if (/^motion\//i.test(path)) {
            const clip = new File([new Uint8Array(raw)], path.split('/').pop()!, {
              lastModified: file.lastModified,
            })
            zipMotions.set(clip.name, clip)
          } else
            queue(
              new File([new Uint8Array(raw)], path.split('/').pop()!, {
                lastModified: file.lastModified,
              }),
            )
        }
      } else {
        failed++
        problems.push(file.name + '：不支持的文件格式')
      }
    } catch {
      failed++
    }
  }
  const seen = new Set<string>()
  for (const config of configs) {
    try {
      const json: unknown = JSON.parse(config)
      if (!json || typeof json !== 'object' || !('photos' in json) || !Array.isArray(json.photos))
        throw Error()
      if ('audio' in json && json.audio && typeof json.audio === 'object') {
        const info = json.audio as { name?: unknown; type?: unknown }
        audioMeta = {
          name: typeof info.name === 'string' ? info.name.slice(0, 80) : undefined,
          type: typeof info.type === 'string' ? info.type : undefined,
        }
      }
      for (const row of json.photos) {
        const record = parseRecord(row)
        if (!record || seen.has(record.id)) continue
        const old = existing.get(record.id)
        const clip = record.motion ? zipMotions.get(record.motion.file) : undefined
        if (record.motion) zipMotions.delete(record.motion.file)
        if (old && old.month === record.month && old.file === record.file) {
          // 合并已有照片的配置，不覆盖其本地原件或来源。
          if (record.local) pictures.get(record.file)?.shift()
          const merged: Entry = {
            ...old,
            ...record,
            local: old.local,
            demo: old.demo,
            anchor: undefined,
          }
          // 备份里声明了动态视频却缺失时，不留下指向空文件的记录。
          if (merged.motion && !clip && !old.motion) delete merged.motion
          items.push({ data: merged, motion: clip })
        } else if (!old && record.local) {
          const photo = pictures.get(record.file)?.shift()
          if (photo && (!record.motion || clip)) items.push({ data: record, file: photo, motion: clip })
          else failed++
        }
        seen.add(record.id)
      }
    } catch {
      failed++
    }
  }
  // 同名照片 + 视频视为手机实况照片（如 IMG_0001.JPG / IMG_0001.HEIC + IMG_0001.MOV）。
  const clips = new Map<string, File[]>()
  for (const video of videos) {
    const stem = video.name.replace(/\.[^.]+$/, '').toLowerCase()
    const list = clips.get(stem) ?? []
    list.push(video)
    clips.set(stem, list)
  }
  const takeClip = (name: string) => {
    const list = clips.get(name.replace(/\.[^.]+$/, '').toLowerCase())
    return list?.shift()
  }
  for (const group of pictures.values()) {
    for (const file of group) {
      try {
        const paired = takeClip(file.name)
        if (paired) {
          const type = videoType(paired.name)
          const data = await metadata(file, target)
          let still: Blob = file
          if (/\.(heic|heif)$/i.test(file.name)) {
            // 浏览器通常无法直接解码 HEIC 静帧，改用实况视频的首帧作为封面。
            still = await videoPoster(paired)
            data.file = data.file.replace(/\.[^.]+$/, '') + '.jpg'
          }
          data.motion = { file: motionName(data.id, type), type }
          items.push({ data, file: still, motion: paired })
          continue
        }
        if (/\.jpe?g$/i.test(file.name) && file.size > 8192) {
          const buffer = await file.arrayBuffer()
          const bytes = new Uint8Array(buffer)
          const clip = embeddedVideo(bytes)
          if (clip) {
            const data = await metadata(file, target)
            const still = new File([bytes.subarray(0, clip.start)], file.name, {
              type: 'image/jpeg',
              lastModified: file.lastModified,
            })
            const video = new Blob([bytes.subarray(clip.start)], { type: clip.type })
            data.motion = { file: motionName(data.id, clip.type), type: clip.type }
            items.push({ data, file: still, motion: video })
            continue
          }
        }
        items.push({ data: await metadata(file, target), file })
      } catch (error) {
        failed++
        problems.push(file.name + '：' + (error instanceof Error ? error.message : '无法读取图片'))
      }
    }
  }
  for (const list of clips.values()) {
    for (const video of list) {
      try {
        const type = videoType(video.name)
        const still = await videoPoster(video)
        const data = await metadata(video, target)
        data.file = data.file.replace(/\.[^.]+$/, '') + '.jpg'
        data.motion = { file: motionName(data.id, type), type }
        items.push({ data, file: still, motion: video })
      } catch (error) {
        failed++
        problems.push(video.name + '：' + (error instanceof Error ? error.message : '无法读取视频'))
      }
    }
  }
  let audio: { blob: Blob; name: string; type: string } | undefined
  if (audioFile) {
    audio = {
      blob: audioFile,
      name: (audioMeta?.name || '未命名音乐').slice(0, 80),
      type: audioMeta?.type || audioFile.type || '',
    }
  }
  return { items, failed, audio, problems }
}
