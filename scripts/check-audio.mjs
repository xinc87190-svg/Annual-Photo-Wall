// 留声机与背景音乐：点击模型添加音乐、播放/暂停、刷新后自动播放、离线导出内嵌音频、发布到网站与访客自动播放。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createLocalStore } from '../server/local-store.mjs'
import { createGalleryServer } from '../server/server.mjs'

const password = 'test-pass-2026'
const tempRoot = mkdtempSync(join(tmpdir(), 'gallery-audio-'))
mkdirSync('test-results', { recursive: true })

function wav(freq, seconds = 0.8, rate = 22050) {
  const samples = Math.floor(seconds * rate)
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples * 2, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++)
    buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 4000), 44 + i * 2)
  return buffer
}
const first = wav(440)
const second = wav(523)

const servers = []
async function startServer() {
  const dataDir = join(tempRoot, 'srv-' + servers.length)
  const app = createGalleryServer({
    dataDir,
    htmlPath: resolve('dist/index.html'),
    rawStore: createLocalStore(join(dataDir, 'gallery')),
    adminPassword: password,
    trustLocal: false,
  })
  await new Promise((done) => app.server.listen(0, '127.0.0.1', done))
  const entry = { ...app, origin: 'http://127.0.0.1:' + app.server.address().port, dataDir }
  servers.push(entry)
  return entry
}

try {
  const browser = await chromium.launch({
    executablePath: [
      process.env.CHROME_PATH,
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      chromium.executablePath(),
    ].find((file) => file && existsSync(file)),
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  const errors = []
  const create = async (options = {}) => {
    const context = await browser.newContext({
      viewport: { width: 1400, height: 900 },
      locale: 'zh-CN',
      serviceWorkers: 'block',
      ...options,
    })
    context.on('page', (p) => {
      p.on('pageerror', (error) => errors.push(String(error)))
      p.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })
    })
    await context.addInitScript(() => {
      try {
        Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true })
      } catch {
        // 忽略
      }
    })
    return { context, page: await context.newPage() }
  }
  const ready = async (page) => {
    await page.waitForFunction(() => window.galleryCheck && !window.galleryCheck().flying, undefined, {
      timeout: 120000,
    })
    await page.waitForTimeout(400)
  }
  const check = (page) =>
    page.evaluate(() => {
      const g = window.galleryCheck()
      return { music: g.music, gramophone: g.gramophone, at: g.gramophoneAt }
    })
  const wake = async (page) => {
    // 真实点击一次可解除浏览器自动播放限制，随后音乐应自动开始。
    // 点底部提示条这一中性区域，避免误触照片或留声机。
    await page.locator('#hints').click()
    await page.waitForFunction(() => window.galleryCheck().music === true, undefined, { timeout: 8000 })
  }
  const turnAround = async (page) => {
    for (let i = 0; i < 3; i++) {
      await page.mouse.move(1100, 450)
      await page.mouse.down()
      await page.mouse.move(750, 450, { steps: 6 })
      await page.mouse.up()
    }
    await page.waitForTimeout(300)
  }
  try {
    // ---------- 本地离线版：点击留声机、添加音乐、播放/暂停、刷新后自动播放 ----------
    const localRun = await create()
    const local = localRun.page
    await local.goto(pathToFileURL(resolve('dist/index.html')).href)
    await ready(local)
    let state = await check(local)
    assert.equal(state.gramophone, true, '展厅缺少留声机模型')
    assert.equal(await local.isVisible('#music'), false, '初始不应显示音乐按钮')
    assert.equal(state.music, false, '初始不应发出声音')
    await turnAround(local)
    const at = (await check(local)).at
    assert.ok(at && at.x > 150 && at.x < 1250 && at.y > 100 && at.y < 800, '留声机未出现在视野中')
    await local.mouse.click(at.x, at.y)
    await local.waitForSelector('#audioDialog[open]', { timeout: 5000 })
    assert.ok((await local.innerText('#audioState')).includes('还没有添加音乐'))
    await local.setInputFiles('#audioFile', { name: '夜曲.wav', mimeType: 'audio/wav', buffer: first })
    await local.waitForFunction(
      () => document.querySelector('#audioState').textContent.includes('夜曲'),
      undefined,
      { timeout: 15000 },
    )
    await local.waitForSelector('#music:not([hidden])', { timeout: 5000 })
    await local.click('#audioClose')
    await wake(local)
    assert.ok(await local.evaluate(() => document.getElementById('music').classList.contains('playing')))
    await local.waitForTimeout(500)
    await local.click('#music')
    await local.waitForFunction(() => window.galleryCheck().music === false, undefined, { timeout: 5000 })
    await local.click('#music')
    await local.waitForFunction(() => window.galleryCheck().music === true, undefined, { timeout: 5000 })
    await local.reload()
    await ready(local)
    assert.equal(await local.isVisible('#music'), true, '刷新后音乐按钮应仍在')
    await wake(local)
    await local.waitForTimeout(400)
    console.log('本地留声机：点击模型添加音乐、播放/暂停、刷新后自动播放通过')

    // ---------- 顶部「分享」导出的离线 HTML：内嵌音频并自动播放 ----------
    const waiting = local.waitForEvent('download')
    await local.click('#share')
    const download = await waiting
    const offlineFile = join(tempRoot, 'offline-audio.html')
    await download.saveAs(offlineFile)
    const offline = await create()
    await offline.context.route(/^https?:/, (route) => {
      errors.push('离线展厅发起了网络请求 ' + route.request().url())
      return route.abort()
    })
    await offline.page.goto(pathToFileURL(offlineFile).href)
    await ready(offline.page)
    const packAudio = await offline.page.evaluate(
      () => JSON.parse(document.getElementById('galleryOffline').textContent).audio,
    )
    assert.equal(packAudio.name, '夜曲')
    assert.equal(packAudio.type, 'audio/wav')
    assert.ok(packAudio.data.length > 1000)
    assert.equal(await offline.page.isVisible('#music'), true, '离线展厅应显示音乐按钮')
    await wake(offline.page)
    assert.ok(await offline.page.evaluate(() => document.getElementById('music').classList.contains('playing')))
    // 访客点击留声机可暂停 / 继续
    await offline.page.waitForTimeout(500)
    await turnAround(offline.page)
    const offlineAt = (await check(offline.page)).at
    await offline.page.mouse.click(offlineAt.x, offlineAt.y)
    await offline.page.waitForFunction(() => window.galleryCheck().music === false, undefined, { timeout: 5000 })
    await offline.page.mouse.click(offlineAt.x, offlineAt.y)
    await offline.page.waitForFunction(() => window.galleryCheck().music === true, undefined, { timeout: 5000 })
    await offline.context.close()
    console.log('离线展厅 HTML 内嵌音频，离线打开自动播放且点击留声机可暂停/继续通过')

    // ---------- 更换与移除音乐 ----------
    await local.reload()
    await ready(local)
    await turnAround(local)
    const at2 = (await check(local)).at
    await local.mouse.click(at2.x, at2.y)
    await local.waitForSelector('#audioDialog[open]', { timeout: 5000 })
    assert.ok((await local.innerText('#audioState')).includes('夜曲'))
    await local.setInputFiles('#audioFile', { name: '清晨.wav', mimeType: 'audio/wav', buffer: second })
    await local.waitForFunction(
      () => document.querySelector('#audioState').textContent.includes('清晨'),
      undefined,
      { timeout: 15000 },
    )
    await local.click('#audioClose')
    await local.reload()
    await ready(local)
    assert.equal(await local.isVisible('#music'), true)
    await turnAround(local)
    const at3 = (await check(local)).at
    await local.mouse.click(at3.x, at3.y)
    await local.waitForSelector('#audioDialog[open]', { timeout: 5000 })
    assert.ok((await local.innerText('#audioState')).includes('清晨'), '更换后的音乐未保存')
    await local.click('#audioRemove')
    await local.waitForFunction(
      () => window.galleryCheck().music === false && document.getElementById('music').hidden,
      undefined,
      { timeout: 5000 },
    )
    assert.ok((await local.innerText('#audioState')).includes('还没有添加音乐'))
    await local.click('#audioClose')
    await local.reload()
    await ready(local)
    assert.equal(await local.isVisible('#music'), false, '移除并刷新后不应再有音乐')
    assert.equal((await check(local)).music, false)
    await localRun.context.close()
    console.log('本地留声机：更换音乐持久化、移除后不再播放通过')

    // ---------- 发布到网站：上传音频、访客自动播放、管理页拉取、移除后下线 ----------
    const owner = await startServer()
    const origin = owner.origin
    const login = await fetch(origin + '/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ password, next: '/edit' }),
      redirect: 'manual',
    })
    assert.equal(login.status, 303)
    const cookie = String(login.headers.get('set-cookie')).split(';')[0]
    const auth = { cookie, origin, 'x-gallery-action': 'publish' }
    let response = await fetch(origin + '/api/audio', { method: 'PUT', headers: auth, body: Buffer.from('not an audio file at all') })
    assert.equal(response.status, 400, '非法音频应被拒绝')
    response = await fetch(origin + '/api/audio', { method: 'PUT', headers: auth, body: first })
    assert.equal(response.status, 200)
    const uploaded = await response.json()
    assert.match(uploaded.file, /^[a-f0-9]{64}\.wav$/)
    assert.equal(uploaded.type, 'audio/wav')
    const photos = [
      {
        month: 6,
        caption: '音乐测试',
        story: '',
        date: '2026-06-01',
        shape: 'natural',
        style: 'white',
        demo: 1,
        file: '',
        placement: { x: 0, y: 0, rotation: 0, width: 0.5 },
      },
    ]
    const jsonHeaders = { ...auth, 'content-type': 'application/json' }
    response = await fetch(origin + '/api/gallery', {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({ version: '', photos, audio: { file: uploaded.file, name: '夜曲', type: 'audio/wav' } }),
    })
    assert.equal(response.status, 200)
    const published = await response.json()
    response = await fetch(origin + '/api/audio/' + uploaded.file)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'audio/wav')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), first)
    response = await fetch(origin + '/api/audio/' + uploaded.file, { headers: { range: 'bytes=0-99' } })
    assert.equal(response.status, 206)
    assert.equal((await response.arrayBuffer()).byteLength, 100)
    response = await fetch(origin + '/api/audio/' + 'a'.repeat(64) + '.wav')
    assert.equal(response.status, 404)

    const guest = await create()
    await guest.page.goto(origin + '/')
    await ready(guest.page)
    assert.equal(await guest.page.isVisible('#music'), true, '访客页应显示音乐按钮')
    await wake(guest.page)
    assert.ok(await guest.page.evaluate(() => document.getElementById('music').classList.contains('playing')))
    await guest.page.waitForTimeout(500)
    await guest.page.click('#music')
    await guest.page.waitForFunction(() => window.galleryCheck().music === false, undefined, { timeout: 5000 })
    await guest.page.click('#music')
    await guest.page.waitForFunction(() => window.galleryCheck().music === true, undefined, { timeout: 5000 })

    // 新浏览器的管理页：登录后随线上展厅拉取音频并播放
    const admin = await create()
    await admin.page.goto(origin + '/edit')
    await admin.page.fill('#password', password)
    await admin.page.click('#loginButton')
    await ready(admin.page)
    assert.equal(await admin.page.isVisible('#music'), true, '管理页应载入线上音乐')
    await wake(admin.page)
    await admin.context.close()
    await guest.context.close()
    console.log('发布到网站：音频上传、读取、访客页与管理页自动播放通过')

    // 移除音乐重新发布：旧音频地址失效，访客页不再展示
    response = await fetch(origin + '/api/gallery', {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({ version: published.version, photos, audio: null }),
    })
    assert.equal(response.status, 200)
    response = await fetch(origin + '/api/audio/' + uploaded.file)
    assert.equal(response.status, 404)
    const guest2 = await create()
    await guest2.page.goto(origin + '/')
    await ready(guest2.page)
    assert.equal(await guest2.page.isVisible('#music'), false, '下线后访客页不应显示音乐按钮')
    assert.equal((await check(guest2.page)).music, false)
    await guest2.context.close()
    console.log('重新发布移除音乐后旧音频失效、访客页不再展示通过')

    assert.deepEqual(errors, [], '浏览器出现错误或离线展厅发起了网络请求')
  } finally {
    await browser.close()
  }
} finally {
  for (const server of servers) server.server.close()
  rmSync(tempRoot, { recursive: true, force: true })
}
