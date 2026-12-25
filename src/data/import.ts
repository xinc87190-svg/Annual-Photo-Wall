import { strFromU8, unzipSync } from 'fflate'
import { two, type Entry, type Placement, type FrameShape } from './photos'

export const imagePattern = /\.(jpe?g|png|webp|avif|bmp|gif)$/i
export interface ImportItem {
  data: Entry
  file?: File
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
  return data
}

// 兼容第一版导出的 ZIP / JSON。仅匹配清单里的文件名，不把路径写入文件系统。
export async function readBatch(files: File[], existing: Map<string, Entry>, target?: number) {
  const pictures = new Map<string, File[]>(),
    configs: string[] = []
  const items: ImportItem[] = []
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
      else if (!target && /\.json$/i.test(file.name)) configs.push(await file.text())
      else if (!target && /\.zip$/i.test(file.name)) {
        let bytes = 0
        const content = unzipSync(new Uint8Array(await file.arrayBuffer()), {
          filter: (f) => {
            if (
              !/^(?:gallery\.json|audio\/track\.[a-z0-9]{2,5}|(?:photos\/)?[^/\\]+\.(jpe?g|png|webp|avif|bmp|gif))$/i.test(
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
          else
            queue(
              new File([new Uint8Array(raw)], path.split('/').pop()!, {
                lastModified: file.lastModified,
              }),
            )
        }
      } else failed++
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
        if (old && old.month === record.month && old.file === record.file) {
          // 合并已有照片的配置，不覆盖其本地原件或来源。
          if (record.local) pictures.get(record.file)?.shift()
          items.push({
            data: { ...old, ...record, local: old.local, demo: old.demo, anchor: undefined },
          })
        } else if (!old && record.local) {
          const photo = pictures.get(record.file)?.shift()
          if (photo) items.push({ data: record, file: photo })
          else failed++
        }
        seen.add(record.id)
      }
    } catch {
      failed++
    }
  }
  for (const group of pictures.values())
    for (const file of group) items.push({ data: await metadata(file, target), file })
  let audio: { blob: Blob; name: string; type: string } | undefined
  if (audioFile) {
    audio = {
      blob: audioFile,
      name: (audioMeta?.name || '未命名音乐').slice(0, 80),
      type: audioMeta?.type || audioFile.type || '',
    }
  }
  return { items, failed, audio }
}
