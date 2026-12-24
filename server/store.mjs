import { createHash, randomBytes } from 'node:crypto'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const imageName = /^[a-f0-9]{64}\.jpg$/
const shapes = ['natural', 'square', 'portrait', 'landscape', 'round', 'arch', 'heart', 'custom']
const styles = ['white', 'instant', 'wood']
const manifestKey = 'manifest.json'
const imageKey = (name) => 'images/' + name

export function validPhoto(p) {
  if (!p || !Number.isInteger(p.month) || p.month < 1 || p.month > 12) return false
  if (typeof p.caption !== 'string' || typeof p.date !== 'string' || typeof p.story !== 'string')
    return false
  if (!styles.includes(p.style) || !shapes.includes(p.shape)) return false
  if (p.shape === 'custom' && !(Number.isFinite(p.ratio) && p.ratio >= 0.25 && p.ratio <= 4))
    return false
  const q = p.placement
  if (!q || ![q.x, q.y, q.rotation, q.width].every(Number.isFinite) || q.width <= 0 || q.width > 1.6)
    return false
  if (p.demo !== undefined)
    return Number.isInteger(p.demo) && p.demo > 0 && p.demo <= 12 && p.file === ''
  return typeof p.file === 'string' && imageName.test(p.file)
}

// 不对外暴露本机 ID、原始文件名、EXIF 字段或内部存储标记。
function cleanPhoto(p, i) {
  const {
    month,
    caption,
    story,
    date,
    shape,
    style,
    file,
    demo,
    placement: { x, y, rotation, width },
  } = p
  return {
    id: demo ? 'art:' + month + ':' + demo : 'print:' + i,
    month,
    caption,
    story,
    date,
    shape,
    style,
    file,
    demo,
    ratio: shape === 'custom' ? p.ratio : undefined,
    placement: { x, y, rotation, width },
  }
}

export function createGallery(raw) {
  // 同一进程内的写入排队执行，保证「检查版本 → 写入清单」原子完成。
  let queue = Promise.resolve()
  function exclusive(task) {
    const run = queue.then(task, task)
    queue = run.catch(() => {})
    return run
  }
  async function read() {
    const bytes = await raw.get(manifestKey)
    if (!bytes) return { version: '', photos: null }
    const data = JSON.parse(new TextDecoder().decode(bytes))
    return {
      version: typeof data.version === 'string' ? data.version : '',
      photos: Array.isArray(data.photos) ? data.photos : null,
      publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : undefined,
    }
  }
  return {
    async snapshot() {
      const { version, photos, publishedAt } = await read()
      return publishedAt ? { version, photos, publishedAt } : { version, photos }
    },
    async image(name) {
      if (!imageName.test(name)) return null
      const { photos } = await read()
      // 只有当前公开清单里的照片可以通过网址读取。
      if (!photos?.some((p) => p.file === name)) return null
      return raw.get(imageKey(name))
    },
    async saveImage(bytes) {
      if (bytes.length > 8 * 1024 * 1024) throw new HttpError(413, '上传内容过大')
      if (bytes.length < 3 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255)
        throw new HttpError(400, '图片格式有误')
      const file = createHash('sha256').update(bytes).digest('hex') + '.jpg'
      await raw.put(imageKey(file), bytes, 'image/jpeg')
      return { file }
    },
    publish(body) {
      return exclusive(async () => {
        if (!Array.isArray(body?.photos) || !body.photos.every(validPhoto))
          throw new HttpError(400, '照片清单不完整')
        const before = await read()
        if (body.version !== before.version)
          throw new HttpError(409, '其他窗口已更新展厅，请确认最新版本后重试。')
        const photos = body.photos.map(cleanPhoto)
        const names = new Set(photos.map((p) => p.file).filter(Boolean))
        const previous = new Set((before.photos || []).map((p) => p.file).filter(Boolean))
        const payload = {
          version: randomBytes(12).toString('hex'),
          photos,
          publishedAt: new Date().toISOString(),
        }
        // 新图先到，清单后换；旧展厅在提交前始终保持完整。
        await raw.put(manifestKey, new TextEncoder().encode(JSON.stringify(payload)), 'application/json')
        const retired = [...previous].filter((name) => !names.has(name))
        if (retired.length) raw.deleteMany(retired.map(imageKey)).catch(() => {})
        return { version: payload.version, publishedAt: payload.publishedAt }
      })
    },
  }
}
