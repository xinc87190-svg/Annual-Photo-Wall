import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createLocalStore } from './local-store.mjs'
import { loginPage } from './login-page.mjs'
import { HttpError, createGallery } from './store.mjs'
import { collectAddresses } from './addresses.mjs'

const COOKIE = 'gallery_admin'
const SESSION_SECONDS = 30 * 24 * 60 * 60
const MAX_BODY = 8 * 1024 * 1024
const MAX_AUDIO = 30 * 1024 * 1024
const MAX_MOTION = 200 * 1024 * 1024
const baseHeaders = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'SAMEORIGIN',
}

function generatePassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const pick = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('')
  return pick() + '-' + pick() + '-' + pick()
}
function plain(res, status, body) {
  res.writeHead(status, { ...baseHeaders, 'content-type': 'text/plain; charset=utf-8' })
  res.end(body)
}
function json(res, value, status = 200) {
  res.writeHead(status, { ...baseHeaders, 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}
function redirect(res, location, status = 303) {
  res.writeHead(status, { ...baseHeaders, location })
  res.end()
}
function within(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('存储响应超时')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}
function safeNext(value) {
  return typeof value === 'string' && /^\/edit(?:\?[A-Za-z0-9_%=&.-]*)?$/.test(value) ? value : '/edit'
}
function parseFields(buffer, type = '') {
  const text = buffer.toString('utf8')
  if (type.includes('application/json')) {
    try {
      const data = JSON.parse(text)
      return data && typeof data === 'object' ? data : {}
    } catch {
      return {}
    }
  }
  return Object.fromEntries(new URLSearchParams(text))
}
async function readBody(req, limit) {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > limit) throw new HttpError(413, '上传内容过大')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size <= limit) chunks.push(chunk)
  }
  if (size > limit) throw new HttpError(413, '上传内容过大')
  return Buffer.concat(chunks)
}
const isLoopback = (address = '') =>
  address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
function isLoopbackHost(host = '') {
  try {
    const name = new URL('http://' + host).hostname
    return name === 'localhost' || name === '127.0.0.1' || name === '[::1]'
  } catch {
    return false
  }
}
function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return false
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}
function cookieValue(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=')
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim()
  }
  return ''
}

export function createGalleryServer({
  dataDir = resolve('data'),
  htmlPath = resolve('dist/index.html'),
  rawStore,
  adminPassword = '',
  trustLocal = true,
  log = (message) => console.error(message),
} = {}) {
  const stateDir = resolve(dataDir)
  mkdirSync(stateDir, { recursive: true })

  let password = adminPassword
  let passwordSource = 'env'
  if (!password) {
    const file = join(stateDir, 'admin-password.txt')
    try {
      password = readFileSync(file, 'utf8').trim()
    } catch {
      password = ''
    }
    passwordSource = 'file'
    if (!password) {
      password = generatePassword()
      writeFileSync(file, password + '\n', { mode: 0o600 })
      passwordSource = 'generated'
    }
  }
  const secretFile = join(stateDir, 'session.key')
  let secret = ''
  try {
    secret = readFileSync(secretFile, 'utf8').trim()
  } catch {
    secret = ''
  }
  if (!secret) {
    secret = randomBytes(32).toString('hex')
    writeFileSync(secretFile, secret + '\n', { mode: 0o600 })
  }

  const resolvedHTML = resolve(htmlPath)
  let appHTML
  try {
    appHTML = readFileSync(resolvedHTML, 'utf8')
  } catch {
    throw Error('未找到 ' + resolvedHTML + '，请先运行 npm run build 生成网页。')
  }
  if (!appHTML.includes('<html lang="zh-CN"'))
    throw Error('网页模板格式不符合预期，请重新运行 npm run build。')

  const gallery = createGallery(rawStore ?? createLocalStore(join(stateDir, 'gallery')))
  const pages = new Map()
  const attempts = new Map()

  function matchesPassword(input) {
    const a = createHash('sha256').update(String(input ?? '')).digest()
    const b = createHash('sha256').update(password).digest()
    return timingSafeEqual(a, b)
  }
  function sessionValue(expires) {
    return expires + '.' + createHmac('sha256', secret).update('admin:' + expires).digest('hex')
  }
  function hasSession(req) {
    const value = cookieValue(req, COOKIE)
    const dot = value.indexOf('.')
    if (dot < 1) return false
    const expires = Number(value.slice(0, dot))
    if (!Number.isInteger(expires) || expires < Date.now()) return false
    const expected = Buffer.from(sessionValue(expires))
    const actual = Buffer.from(value)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  }
  function grantSession(res, req) {
    const expires = Date.now() + SESSION_SECONDS * 1000
    const secure =
      String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'
        ? '; Secure'
        : ''
    res.setHeader(
      'set-cookie',
      COOKIE +
        '=' +
        sessionValue(expires) +
        '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' +
        SESSION_SECONDS +
        secure,
    )
  }
  const clearSession = (res) =>
    res.setHeader('set-cookie', COOKIE + '=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0')

  // 同一台设备（回环地址 + localhost 主机名）默认免口令；经内网穿透或反向代理转发的请求不算本机。
  const proxied = (req) =>
    Boolean(
      req.headers['x-forwarded-for'] ||
        req.headers['x-forwarded-host'] ||
        req.headers['x-forwarded-proto'] ||
        req.headers.forwarded ||
        req.headers.via,
    )
  const isAdmin = (req) =>
    hasSession(req) ||
    (trustLocal &&
      !proxied(req) &&
      isLoopback(req.socket.remoteAddress) &&
      isLoopbackHost(req.headers.host))

  function loginBlocked(ip) {
    const entry = attempts.get(ip)
    if (!entry) return false
    if (entry.until > Date.now()) return true
    if (Date.now() - entry.seen > 10 * 60 * 1000) attempts.delete(ip)
    return false
  }
  function noteFailure(ip) {
    const entry = attempts.get(ip) ?? { count: 0, until: 0, seen: Date.now() }
    entry.count++
    entry.seen = Date.now()
    if (entry.count >= 8) {
      entry.until = Date.now() + 10 * 60 * 1000
      entry.count = 0
    }
    attempts.set(ip, entry)
  }

  function sendLogin(req, res, next, error, status) {
    const html = loginPage({ next, error })
    const headers = { ...baseHeaders, 'content-type': 'text/html; charset=utf-8', vary: 'accept-encoding' }
    if (String(req.headers['accept-encoding'] || '').includes('gzip')) {
      res.writeHead(status, { ...headers, 'content-encoding': 'gzip' })
      res.end(gzipSync(Buffer.from(html), { level: 6 }))
    } else {
      res.writeHead(status, headers)
      res.end(html)
    }
  }
  function renderPage(mode, snapshot, meta) {
    let extra = ''
    if (snapshot) {
      const safe = JSON.stringify(snapshot)
        .replaceAll('<', '\\u003c')
        .replaceAll('>', '\\u003e')
        .replaceAll('&', '\\u0026')
      extra += '<script type="application/json" id="initialGallery">' + safe + '</script>'
    }
    if (meta) {
      // 只注入管理页，供发布弹窗一键选用本机局域网 / 公网 IPv6 地址。
      const safe = JSON.stringify(meta).replaceAll('<', '\\u003c')
      extra += '<script type="application/json" id="galleryAddresses">' + safe + '</script>'
    }
    const page = appHTML.replace(
      '<html lang="zh-CN"',
      '<html data-gallery="' + mode + '" lang="zh-CN"',
    )
    // 单文件里的 JS 字符串本身也可能包含 "</head>"，因此必须插到文档最后一个 </head> 前。
    const headEnd = page.lastIndexOf('</head>')
    if (headEnd < 0) throw Error('网页模板缺少 </head>，请重新运行 npm run build。')
    return page.slice(0, headEnd) + extra + page.slice(headEnd)
  }
  async function serveApp(req, res, mode) {
    // 只注入已经公开的清单；存储暂时不可用时也要能返回编辑页外壳。
    let snapshot = null
    try {
      snapshot = await within(gallery.snapshot(), 2500)
    } catch {
      snapshot = null
    }
    const meta =
      mode === 'edit'
        ? { ...collectAddresses(), port: req.socket.localPort || 80 }
        : null
    const key =
      mode +
      ':' +
      (snapshot?.version ?? '?') +
      (meta ? ':' + meta.port + ':' + meta.ipv4.join(',') + ':' + meta.ipv6.join(',') : '')
    let entry = pages.get(key)
    if (!entry) {
      const buffer = Buffer.from(renderPage(mode, snapshot, meta))
      entry = { html: buffer, gzip: gzipSync(buffer, { level: 6 }) }
      pages.set(key, entry)
      if (pages.size > 8) pages.delete(pages.keys().next().value)
    }
    const headers = { ...baseHeaders, 'content-type': 'text/html; charset=utf-8', vary: 'accept-encoding' }
    if (String(req.headers['accept-encoding'] || '').includes('gzip')) {
      res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': entry.gzip.length })
      res.end(entry.gzip)
    } else {
      res.writeHead(200, { ...headers, 'content-length': entry.html.length })
      res.end(entry.html)
    }
  }

  async function login(req, res) {
    const ip = req.socket.remoteAddress || ''
    if (loginBlocked(ip)) return sendLogin(req, res, '/edit', '尝试次数过多，请十分钟后再试。', 429)
    const body = await readBody(req, 16 * 1024)
    const fields = parseFields(body, String(req.headers['content-type'] || ''))
    const next = safeNext(fields.next)
    if (!matchesPassword(fields.password)) {
      noteFailure(ip)
      return sendLogin(req, res, next, '口令不正确，请再试一次。', 401)
    }
    attempts.delete(ip)
    grantSession(res, req)
    return redirect(res, next)
  }
  async function uploadImage(req, res) {
    const body = await readBody(req, MAX_BODY)
    return json(res, await gallery.saveImage(new Uint8Array(body)))
  }
  async function uploadAudio(req, res) {
    const body = await readBody(req, MAX_AUDIO)
    return json(res, await gallery.saveAudio(new Uint8Array(body)))
  }
  async function uploadMotion(req, res) {
    const body = await readBody(req, MAX_MOTION)
    return json(res, await gallery.saveMotion(new Uint8Array(body)))
  }
  async function sendAudio(req, res, name) {
    return sendMedia(req, res, await gallery.audioFile(name))
  }
  async function sendMotion(req, res, name) {
    return sendMedia(req, res, await gallery.motionFile(name))
  }
  async function sendMedia(req, res, result) {
    if (!result) return plain(res, 404, '找不到此内容')
    const bytes = Buffer.from(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength)
    const headers = { ...baseHeaders, 'content-type': result.type, 'accept-ranges': 'bytes' }
    const range = req.headers.range
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim())
      if (match && (match[1] !== '' || match[2] !== '')) {
        let start = match[1] === '' ? NaN : Number(match[1])
        let end = match[2] === '' ? NaN : Number(match[2])
        if (Number.isNaN(start)) {
          // 后缀范围：最后 N 字节
          start = Math.max(0, bytes.length - end)
          end = bytes.length - 1
        } else {
          if (Number.isNaN(end)) end = bytes.length - 1
          end = Math.min(end, bytes.length - 1)
        }
        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < bytes.length) {
          res.writeHead(206, {
            ...headers,
            'content-range': 'bytes ' + start + '-' + end + '/' + bytes.length,
            'content-length': end - start + 1,
          })
          return res.end(bytes.subarray(start, end + 1))
        }
        res.writeHead(416, { ...headers, 'content-range': 'bytes */' + bytes.length })
        return res.end()
      }
    }
    res.writeHead(200, { ...headers, 'content-length': bytes.length })
    return res.end(bytes)
  }
  async function publishManifest(req, res) {
    const body = await readBody(req, MAX_BODY)
    let parsed = null
    try {
      parsed = JSON.parse(body.toString('utf8'))
    } catch {
      parsed = null
    }
    return json(res, await gallery.publish(parsed))
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'))
    const path = url.pathname
    const method = req.method || 'GET'

    if (method === 'GET') {
      if (path === '/' || path === '/index.html') return serveApp(req, res, 'view')
      if (path === '/edit' || path === '/edit/') {
        const transfer = url.searchParams.has('transfer') ? '?transfer=1' : ''
        if (url.searchParams.has('key')) {
          if (matchesPassword(url.searchParams.get('key'))) {
            grantSession(res, req)
            return redirect(res, '/edit' + transfer)
          }
          return sendLogin(req, res, '/edit' + transfer, '口令不正确，请再试一次。', 401)
        }
        if (!isAdmin(req)) return sendLogin(req, res, '/edit' + transfer, '', 200)
        return serveApp(req, res, 'edit')
      }
      if (path === '/logout') {
        clearSession(res)
        return redirect(res, '/')
      }
      if (path === '/api/gallery') return json(res, await gallery.snapshot())
      if (path.startsWith('/api/images/')) {
        const bytes = await gallery.image(path.slice('/api/images/'.length))
        if (!bytes) return plain(res, 404, '找不到此内容')
        res.writeHead(200, {
          ...baseHeaders,
          'content-type': 'image/jpeg',
          'content-length': bytes.length,
        })
        return res.end(bytes)
      }
      if (path.startsWith('/api/audio/')) return sendAudio(req, res, path.slice('/api/audio/'.length))
      if (path.startsWith('/api/motion/')) return sendMotion(req, res, path.slice('/api/motion/'.length))
      return plain(res, 404, '找不到此内容')
    }

    if (path === '/api/login') {
      if (method !== 'POST') return plain(res, 405, '方法不支持')
      return login(req, res)
    }

    // 所有写操作都要求管理员身份、同源浏览器请求和自定义请求头。
    if (!isAdmin(req) || !sameOrigin(req) || req.headers['x-gallery-action'] !== 'publish')
      return plain(res, 403, '仅展厅主人可以发布。')
    if (method !== 'PUT') return plain(res, 405, '方法不支持')
    if (path === '/api/image') return uploadImage(req, res)
    if (path === '/api/audio') return uploadAudio(req, res)
    if (path === '/api/motion') return uploadMotion(req, res)
    if (path === '/api/gallery') return publishManifest(req, res)
    return plain(res, 404, '找不到此内容')
  }

  const server = createServer((req, res) => {
    res.on('error', () => {})
    route(req, res).catch((error) => {
      if (res.destroyed || res.writableEnded) return
      const status = error instanceof HttpError ? error.status : 500
      if (status === 500) log('请求处理出错：' + (error?.stack || error))
      plain(res, status, status === 500 ? '服务器内部错误，请稍后重试。' : error.message)
    })
  })
  return { server, password, passwordSource }
}
