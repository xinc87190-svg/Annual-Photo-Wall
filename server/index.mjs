#!/usr/bin/env node
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { collectAddresses, ipv6Url } from './addresses.mjs'
import { createLocalStore } from './local-store.mjs'
import { createS3Store } from './s3-store.mjs'
import { createGalleryServer } from './server.mjs'

const env = process.env
const root = resolve(import.meta.dirname, '..')
const port = Number(env.PORT || 8787)
const host = env.HOST || '0.0.0.0'
const dataDir = env.GALLERY_DATA ? resolve(env.GALLERY_DATA) : resolve(root, 'data')
const htmlPath = env.GALLERY_HTML ? resolve(env.GALLERY_HTML) : resolve(root, 'dist', 'index.html')
const trustLocal = env.GALLERY_TRUST_LOCAL !== '0'

function fail(message) {
  console.error('启动失败：' + message)
  process.exit(1)
}

mkdirSync(dataDir, { recursive: true })

let rawStore
let storageLabel
if (env.GALLERY_STORAGE === 's3' || env.GALLERY_S3_BUCKET) {
  const options = {
    endpoint: env.GALLERY_S3_ENDPOINT || '',
    region: env.GALLERY_S3_REGION || '',
    bucket: env.GALLERY_S3_BUCKET || '',
    accessKeyId: env.GALLERY_S3_ACCESS_KEY_ID || '',
    secretAccessKey: env.GALLERY_S3_SECRET_ACCESS_KEY || '',
    prefix: env.GALLERY_S3_PREFIX ?? 'annual-memories/',
    pathStyle:
      env.GALLERY_S3_PATH_STYLE === undefined
        ? undefined
        : ['1', 'true', 'yes', 'on'].includes(env.GALLERY_S3_PATH_STYLE.trim().toLowerCase()),
  }
  const labels = {
    endpoint: 'GALLERY_S3_ENDPOINT',
    region: 'GALLERY_S3_REGION',
    bucket: 'GALLERY_S3_BUCKET',
    accessKeyId: 'GALLERY_S3_ACCESS_KEY_ID',
    secretAccessKey: 'GALLERY_S3_SECRET_ACCESS_KEY',
  }
  const missing = Object.keys(labels)
    .filter((key) => !options[key])
    .map((key) => labels[key])
  if (missing.length) fail('使用对象存储时缺少环境变量：' + missing.join('、'))
  rawStore = createS3Store(options)
  storageLabel = 'S3 兼容对象存储 ' + options.bucket + ' @ ' + options.endpoint
} else {
  rawStore = createLocalStore(join(dataDir, 'gallery'))
  storageLabel = '本机磁盘 ' + join(dataDir, 'gallery')
}

let app
try {
  app = createGalleryServer({
    dataDir,
    htmlPath,
    rawStore,
    adminPassword: env.GALLERY_ADMIN_PASSWORD || '',
    trustLocal,
  })
} catch (error) {
  fail(error.message)
}

const { server, password, passwordSource } = app
// 默认 0.0.0.0 时改用 '::' 双栈监听，让 IPv4 和公网 IPv6 都能访问；系统不支持 IPv6 时退回 0.0.0.0。
const bindHost = host === '0.0.0.0' ? '::' : host
let fellBack = false

function onListening() {
  const exposed = bindHost === '::' || host === '::'
  const { ipv4, ipv6 } = exposed ? collectAddresses() : { ipv4: [], ipv6: [] }
  const lines = [
    '',
    '年度回忆 · 自托管展厅已启动',
    '',
    '  本机访客   http://localhost:' + port + '/',
    '  本机管理   http://localhost:' + port + '/edit' + (trustLocal ? '    （本机免口令，直接进入）' : '    （需管理员口令）'),
  ]
  if (ipv4.length)
    lines.push('  局域网访客 ' + ipv4.map((a) => 'http://' + a + ':' + port + '/').join('  '))
  if (ipv6.length) {
    lines.push(
      '  公网 IPv6  ' + ipv6.map((a) => ipv6Url(a, port)).join('  '),
      '             手机流量等 IPv6 网络可直接访问；若外网打不开，请允许 node.exe 通过 Windows 防火墙或放行 TCP ' + port + ' 端口',
    )
  }
  const remote = [
    ...ipv4.map((a) => 'http://' + a + ':' + port + '/edit'),
    ...ipv6.map((a) => ipv6Url(a, port).replace(/\/$/, '') + '/edit'),
  ]
  if (remote.length) lines.push('  远程管理   ' + remote.join('  ') + '    （需管理员口令）')
  lines.push('  存储位置   ' + storageLabel)
  if (env.GALLERY_ADMIN_PASSWORD)
    lines.push('  管理员口令 来自环境变量 GALLERY_ADMIN_PASSWORD')
  else if (passwordSource === 'generated')
    lines.push(
      '  管理员口令 ' + password + '    （刚刚生成，已保存到 ' + join(dataDir, 'admin-password.txt') + '）',
    )
  else
    lines.push(
      '  管理员口令 见 ' + join(dataDir, 'admin-password.txt') + '（远程设备登录 /edit 时使用）',
    )
  lines.push(
    '  分享给朋友 在管理页点「发布」，弹窗会列出检测到的地址，点一下即可生成链接和二维码',
    '  按 Ctrl+C 停止服务',
    '',
  )
  console.log(lines.join('\n'))
}

server.on('error', (error) => {
  if (!fellBack && bindHost === '::' && ['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code)) {
    fellBack = true
    server.listen(port, '0.0.0.0', onListening)
    return
  }
  fail(
    error.code === 'EADDRINUSE'
      ? '端口 ' + port + ' 已被占用，请换一个端口（例如设置环境变量 PORT=8788）。'
      : String(error.message || error),
  )
})
server.listen(port, bindHost, onListening)
