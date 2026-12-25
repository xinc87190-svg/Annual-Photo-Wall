import { createHash, randomBytes } from 'node:crypto'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const imageName = /^[a-f0-9]{64}\.jpg$/
const audioName = /^[a-f0-9]{64}\.(mp3|m4a|wav|ogg|flac|aac|webm)$/
const audioTypes = ['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/aac', 'audio/webm']
const motionName = /^[a-f0-9]{64}\.(mp4|mov|webm|mkv|3gp)$/
const motionTypes = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/3gpp']
const shapes = ['natural', 'square', 'portrait', 'landscape', 'round', 'arch', 'heart', 'custom']
const styles = ['white', 'instant', 'wood']
const manifestKey = 'manifest.json'
const imageKey = (name) => 'images/' + name
const audioKey = (name) => 'audio/' + name
const motionKey = (name) => 'motion/' + name

export function validMotion(m) {
  if (m === undefined || m === null) return true
  if (typeof m !== 'object') return false
  if (typeof m.file !== 'string' || !motionName.test(m.file)) return false
  return typeof m.type === 'string' && motionTypes.includes(m.type)
}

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
  if (!validMotion(p.motion)) return false
  if (p.demo !== undefined)
    return Number.isInteger(p.demo) && p.demo > 0 && p.demo <= 12 && p.file === ''
  return typeof p.file === 'string' && imageName.test(p.file)
}

export function validAudio(a) {
  if (a === undefined || a === null) return true
  if (typeof a !== 'object') return false
  if (typeof a.file !== 'string' || !audioName.test(a.file)) return false
  if (typeof a.type !== 'string' || !audioTypes.includes(a.type)) return false
  return typeof a.name === 'string' && a.name.trim().length > 0 && a.name.length <= 120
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
    motion,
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
    motion: motion ? { file: motion.file, type: motion.type } : undefined,
    placement: { x, y, rotation, width },
  }
}

function cleanAudio(a) {
  if (!a) return null
  return { file: a.file, name: a.name.trim().slice(0, 80), type: a.type }
}

// 根据文件头识别常见音频格式，不信任上传时的扩展名或 Content-Type。
export function sniffAudio(bytes) {
  if (!bytes || bytes.length < 12) return null
  const ascii = (start, length) => Buffer.from(bytes.subarray(start, start + length)).toString('latin1')
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return { ext: 'wav', type: 'audio/wav' }
  if (ascii(0, 4) === 'OggS') return { ext: 'ogg', type: 'audio/ogg' }
  if (ascii(0, 4) === 'fLaC') return { ext: 'flac', type: 'audio/flac' }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3)
    return { ext: 'webm', type: 'audio/webm' }
  if (ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4)
    if (['M4A ', 'M4B ', 'mp42', 'mp41', 'isom', 'iso2', 'dash'].includes(brand))
      return { ext: 'm4a', type: 'audio/mp4' }
  }
  if (ascii(0, 3) === 'ID3') return { ext: 'mp3', type: 'audio/mpeg' }
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return { ext: 'aac', type: 'audio/aac' }
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return { ext: 'mp3', type: 'audio/mpeg' }
  return null
}

// 动态照片的短视频只接受浏览器可播放的常见容器，按文件头识别，不信任扩展名。
export function sniffMotion(bytes) {
  if (!bytes || bytes.length < 16) return null
  const ascii = (start, length) => Buffer.from(bytes.subarray(start, start + length)).toString('latin1')
  if (ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4)
    if (brand === 'qt  ') return { ext: 'mov', type: 'video/quicktime' }
    if (['3gp4', '3gp5', '3gp6', '3gp7', '3gp8', '3gp9', '3gr6', '3gs6', '3ge6', '3gg6', '3g2a', '3g2b', '3g2c'].includes(brand))
      return { ext: '3gp', type: 'video/3gpp' }
    if (
      ['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'iso8', 'iso9', 'mp41', 'mp42', 'avc1', 'hvc1', 'hev1', 'dash', 'mmp4', 'MSNV', 'NDAS', 'M4V ', 'f4v '].includes(
        brand,
      )
    )
      return { ext: 'mp4', type: 'video/mp4' }
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 128))).toString('latin1')
    if (head.includes('webm')) return { ext: 'webm', type: 'video/webm' }
    if (head.includes('matroska')) return { ext: 'mkv', type: 'video/x-matroska' }
  }
  return null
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
    if (!bytes) return { version: '', photos: null, audio: null }
    const data = JSON.parse(new TextDecoder().decode(bytes))
    return {
      version: typeof data.version === 'string' ? data.version : '',
      photos: Array.isArray(data.photos) ? data.photos : null,
      audio: data.audio && typeof data.audio === 'object' ? data.audio : null,
      publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : undefined,
    }
  }
  return {
    async snapshot() {
      const { version, photos, audio, publishedAt } = await read()
      return publishedAt ? { version, photos, audio, publishedAt } : { version, photos, audio }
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
    async audioFile(name) {
      if (!audioName.test(name)) return null
      const { audio } = await read()
      if (!audio || audio.file !== name) return null
      const bytes = await raw.get(audioKey(name))
      if (!bytes) return null
      return { bytes, type: audio.type }
    },
    async saveAudio(bytes) {
      if (bytes.length > 30 * 1024 * 1024) throw new HttpError(413, '音频文件过大')
      const kind = sniffAudio(bytes)
      if (!kind) throw new HttpError(400, '音频格式有误，请使用 MP3、WAV、M4A、OGG、FLAC 等常见格式')
      const file = createHash('sha256').update(bytes).digest('hex') + '.' + kind.ext
      await raw.put(audioKey(file), bytes, kind.type)
      return { file, type: kind.type }
    },
    async motionFile(name) {
      if (!motionName.test(name)) return null
      const { photos } = await read()
      // 只有当前公开清单里引用的动态视频可以通过网址读取。
      const photo = photos?.find((p) => p.motion?.file === name)
      if (!photo) return null
      const bytes = await raw.get(motionKey(name))
      if (!bytes) return null
      return { bytes, type: photo.motion.type }
    },
    async saveMotion(bytes) {
      if (bytes.length > 200 * 1024 * 1024) throw new HttpError(413, '动态照片视频过大')
      const kind = sniffMotion(bytes)
      if (!kind) throw new HttpError(400, '动态照片格式有误，请使用 MP4、MOV、WebM、MKV 或 3GP 视频')
      const file = createHash('sha256').update(bytes).digest('hex') + '.' + kind.ext
      await raw.put(motionKey(file), bytes, kind.type)
      return { file, type: kind.type }
    },
    publish(body) {
      return exclusive(async () => {
        if (!Array.isArray(body?.photos) || !body.photos.every(validPhoto) || !validAudio(body?.audio))
          throw new HttpError(400, '照片清单不完整')
        const before = await read()
        if (body.version !== before.version)
          throw new HttpError(409, '其他窗口已更新展厅，请确认最新版本后重试。')
        const photos = body.photos.map(cleanPhoto)
        const audio = cleanAudio(body.audio)
        const names = new Set(photos.map((p) => p.file).filter(Boolean))
        const previous = new Set((before.photos || []).map((p) => p.file).filter(Boolean))
        const clipNames = new Set(photos.map((p) => p.motion?.file).filter(Boolean))
        const previousClips = new Set((before.photos || []).map((p) => p.motion?.file).filter(Boolean))
        const previousAudio = before.audio?.file
        const payload = {
          version: randomBytes(12).toString('hex'),
          photos,
          audio,
          publishedAt: new Date().toISOString(),
        }
        // 新图与音乐先到，清单后换；旧展厅在提交前始终保持完整。
        await raw.put(manifestKey, new TextEncoder().encode(JSON.stringify(payload)), 'application/json')
        const retired = [...previous].filter((name) => !names.has(name))
        if (retired.length) raw.deleteMany(retired.map(imageKey)).catch(() => {})
        const retiredClips = [...previousClips].filter((name) => !clipNames.has(name))
        if (retiredClips.length) raw.deleteMany(retiredClips.map(motionKey)).catch(() => {})
        if (previousAudio && previousAudio !== audio?.file)
          raw.delete(audioKey(previousAudio)).catch(() => {})
        return { version: payload.version, publishedAt: payload.publishedAt }
      })
    },
  }
}
