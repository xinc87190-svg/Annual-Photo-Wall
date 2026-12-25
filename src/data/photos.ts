import { photos } from 'virtual:gallery'

export const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
export const two = (n: number) => String(n).padStart(2, '0')
export const MAX_EDGE = 1600
export type Style = 'wood' | 'white' | 'instant'
export type FrameShape =
  | 'natural'
  | 'square'
  | 'portrait'
  | 'landscape'
  | 'round'
  | 'arch'
  | 'heart'
  | 'custom'
export interface Photo {
  id: string
  file: string
  month: number
  caption: string
  story?: string
  date: string
  demo?: number
}
// 动态照片 = 静态画面（相框与故事页封面）+ 一段短视频（点击大图后播放）。
export interface Motion {
  file: string
  type: string
}
export function motionExt(type: string, file = '') {
  const ext = file.split('.').pop()?.toLowerCase() ?? ''
  if (['mp4', 'mov', 'webm', 'mkv', '3gp'].includes(ext)) return ext
  if (ext === 'm4v') return 'mp4'
  if (/webm/i.test(type)) return 'webm'
  if (/quicktime/i.test(type)) return 'mov'
  if (/matroska/i.test(type)) return 'mkv'
  if (/3gpp/i.test(type)) return '3gp'
  return 'mp4'
}
export interface Placement {
  x: number
  y: number
  width: number
  rotation: number // 展板局部平面内的弧度
}
export interface Entry extends Photo {
  shape?: FrameShape
  ratio?: number
  order?: number
  anchor?: Placement // 删除其它照片时冻结自动排布位置
  placement?: Placement
  style?: Style
  deleted?: boolean
  local?: boolean
  motion?: Motion
}

// 可以在这里给文件补充标题和日期，或指定没有月份前缀的文件。
// 例 { id:'sea', file:'08-海边.jpg', month:8, caption:'海边的傍晚', date:'2026-08-21' }
export const manifest: Photo[] = []
export function listPhotos(): Photo[] {
  const list = [...manifest]
  for (const file of Object.keys(photos)) {
    if (list.some((p) => p.file === file)) continue
    const match = /^(0[1-9]|1[0-2])-(.+)\.[^.]+$/.exec(file)
    if (!match) continue
    list.push({ id: 'file:' + file, file, month: Number(match[1]), caption: match[2], date: '' })
  }
  if (list.length) return list
  return MONTHS.flatMap((month) =>
    Array.from({ length: 12 }, (_, i) => ({
      id: 'art:' + month + ':' + (i + 1),
      file: '',
      demo: i + 1,
      month,
      date: two(month) + ' 月',
      caption: [
        '山海之间',
        '风经过的地方',
        '向远处看',
        '光落下来的时候',
        '无声的午后',
        '远行记',
        '缓慢的日子',
        '收藏一片天光',
        '路过的风景',
        '日光来信',
        '一段小旅行',
        '季节的尽头',
      ][i],
    })),
  )
}

export function unpack(value: string): ArrayBuffer {
  const raw = atob(value),
    data = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; ++i) data[i] = raw.charCodeAt(i)
  return data.buffer
}
export function sourceFile(file: string) {
  const data = photos[file]
  if (!data) throw Error('找不到 ' + file)
  const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase()
  return new Blob([unpack(data)], { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) })
}
export async function decode(blob: Blob, edge = MAX_EDGE): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  try {
    const scale = Math.min(1, Math.min(edge, MAX_EDGE) / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = '#fffaf1'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    bitmap.close()
  }
}
