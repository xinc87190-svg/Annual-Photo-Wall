// npm test -- http://127.0.0.1:5173/ test-results
// 用全新的浏览器上下文检查默认展览，测试图片和修改不会进入个人相册。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { unzipSync, strFromU8 } from 'fflate'
import { createServer } from 'vite'

const output = resolve(process.argv[3] || 'test-results')
const { CHROME_PATH, PROGRAMFILES, LOCALAPPDATA } = process.env
const windows = [PROGRAMFILES, process.env['PROGRAMFILES(X86)'], LOCALAPPDATA].filter(Boolean)
const binary =
  CHROME_PATH ||
  [
    ...windows.flatMap((base) => [
      join(base, 'Google/Chrome/Application/chrome.exe'),
      join(base, 'Microsoft/Edge/Application/msedge.exe'),
    ]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    chromium.executablePath(),
  ].find((file) => existsSync(file))
assert(binary && existsSync(binary), '请通过环境变量 CHROME_PATH 指定 Chrome 或 Edge 可执行文件')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  executablePath: binary,
  headless: true,
  downloadsPath: output,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const dev = process.argv[2]
  ? undefined
  : await createServer({ server: { host: '127.0.0.1', port: 5182 } })
await dev?.listen()
const url = new URL(process.argv[2] || dev.resolvedUrls.local[0])
const errors = []
const external = new Set()
const inspect = (page) => page.evaluate(() => window.galleryCheck())

async function ready(page) {
  await page.waitForFunction(
    () => typeof window.galleryCheck === 'function' && window.galleryCheck().photos > 0,
    undefined,
    { polling: 150, timeout: 90000 },
  )
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await idle(page)
}

async function idle(page) {
  await page.waitForFunction(() => !window.galleryCheck().flying, undefined, { polling: 100 })
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
}

async function open(mobile = false) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1600, height: 960 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-CN',
    deviceScaleFactor: 1,
    acceptDownloads: true,
  })
  await context.route(/^https?:/, (route) => {
    const request = new URL(route.request().url())
    if (request.origin === url.origin) return route.continue()
    external.add(request.href)
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (err) => errors.push(String(err)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('websocket', (ws) => {
    if (new URL(ws.url()).host !== url.host) external.add(ws.url())
  })
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 })
  await ready(page)
  await page.locator('#scene').waitFor({ state: 'visible' })
  return page
}

async function shot(page, name) {
  await page.mouse.move(3, 3)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
}

async function goToMonth(page, month) {
  await page.locator('[data-month="' + month + '"]').click()
  await idle(page)
  const state = await inspect(page)
  return state.frames.filter(
    (frame) => frame.month === month && frame.x > 0 && frame.x < 1600 && frame.y > 0 && frame.y < 960,
  )
}

async function view(page, photo) {
  const viewer = page.locator('#viewer')
  await page.mouse.move(photo.x, photo.y)
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('#scene')).cursor === 'pointer',
  )
  await page.mouse.click(photo.x, photo.y)
  await viewer.waitFor({ state: 'visible' })
  await viewer.locator('#print canvas, #print img').waitFor({ state: 'visible' })
  await idle(page)
  const original = await viewer.innerText()
  assert.ok(original.includes(photo.caption), '看图浮层应显示选中照片的说明')
  await shot(page, 'viewer')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction((text) => document.querySelector('#viewer').innerText !== text, original)
  await idle(page)
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction((text) => document.querySelector('#viewer').innerText === text, original)
  await idle(page)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })
  await idle(page)
  const restored = (await inspect(page)).frames.find((frame) => frame.id === photo.id)
  assert.ok(restored && Math.hypot(restored.x - photo.x, restored.y - photo.y) < 1, '关闭后应恢复原视角')
  console.log('已验证悬停、看图浮层、前后翻页及 Esc 返回')
}

// 真正生成一个本地 PNG 文件，经浏览器 DataTransfer 触发应用的拖入流程。
async function drop(page, frames) {
  let best = { x: 800, y: 480, distance: -1 }
  for (const x of [650, 750, 850, 950]) {
    for (const y of [405, 555]) {
      const distance = Math.min(...frames.map((f) => Math.hypot(f.x - x, f.y - y)))
      if (distance > best.distance) best = { x, y, distance }
    }
  }
  const result = await page.locator('#scene').evaluate(async (scene, point) => {
    const canvas = document.createElement('canvas')
    canvas.width = 480
    canvas.height = 320
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#406965'
    ctx.fillRect(0, 0, 480, 320)
    ctx.fillStyle = '#ffbd7e'
    ctx.beginPath()
    ctx.arc(240, 160, 74, 0, Math.PI * 2)
    ctx.fill()
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'))
    const file = new File([blob], 'test-photo.png', { type: 'image/png' })
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(file)
    const drag = (type) =>
      scene.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: point.x,
          clientY: point.y,
          dataTransfer,
        }),
      )
    drag('dragover')
    const accepted = window.galleryCheck().preview
    const state = {
      types: dataTransfer.types,
      active: document.querySelector('#edit').getAttribute('aria-pressed'),
      hover: dataTransfer.dropEffect,
      point,
    }
    await new Promise((done) => requestAnimationFrame(done))
    drag('drop')
    return { accepted, size: file.size, state }
  }, best)
  if (!result.accepted) console.log('未出现预览', result.state)
  assert.ok(result.accepted, '拖入点必须命中展板')
  return result.size
}

async function stored(page, id) {
  return page.evaluate(async (id) => {
    function read(request) {
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    }
    const db = await read(indexedDB.open('annual-memories-v1'))
    try {
      const tx = db.transaction(['photos', 'files'])
      const [entry, blob] = await Promise.all(
        ['photos', 'files'].map((name) => read(tx.objectStore(name).get(id))),
      )
      return { entry, size: blob?.size }
    } finally {
      db.close()
    }
  }, id)
}

async function download(page, button, ext) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator(button).click()])
  assert.equal(await download.failure(), null)
  assert.ok(download.suggestedFilename().endsWith(ext), '下载文件扩展名不正确')
  return readFile(await download.path())
}

async function edit(page, frames, count) {
  const month = frames[0].month
  await page.locator('#edit').click()
  const size = await drop(page, frames)
  await page.waitForFunction((n) => window.galleryCheck().photos === n + 1, count)
  await idle(page)
  const added = (await inspect(page)).frames.find(
    (f) => f.month === month && !frames.some((old) => old.id === f.id),
  )
  assert.ok(added, '照片应挂到拖放点对应的月份')
  const saved = await stored(page, added.id)
  assert.equal(saved.size, size)
  assert.ok(saved.entry.local && saved.entry.placement)
  console.log('已验证图片拖入和 IndexedDB 写入，照片数', count, '→', count + 1)

  await page.mouse.move(added.x, added.y)
  await page.mouse.down()
  await page.mouse.move(added.x + 17, added.y + 12, { steps: 3 })
  await page.mouse.up()
  await page.mouse.wheel(0, -100)
  await idle(page)
  await page.keyboard.press('r')
  const caption = '落日停在了湖边'
  await page.locator('#caption').fill(caption)
  await page.locator('#caption').blur()
  await page.waitForFunction(
    ({ id, caption }) => window.galleryCheck().frames.some((f) => f.id === id && f.caption === caption),
    { id: added.id, caption },
  )
  const edited = (await stored(page, added.id)).entry
  const a = saved.entry.placement,
    b = edited.placement
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0.005, '拖动未改变位置')
  assert.ok(b.width > a.width && b.width <= 1.6, '滚轮未放大画框')
  assert.ok(Math.abs(Math.abs(b.rotation - a.rotation) - Math.PI / 12) < 1e-6, 'R 应旋转 15°')
  assert.equal(edited.caption, caption)

  const json = JSON.parse((await download(page, '#export', '.json')).toString('utf8'))
  assert.equal(json.photos.length, count + 1)
  const entry = json.photos.find((p) => p.id === added.id)
  assert.equal(entry.caption, caption)
  assert.equal(entry.month, month)
  assert.deepEqual(entry.placement, b)
  assert.ok(entry.path.startsWith('photos/' + String(month).padStart(2, '0') + '-'))
  const zip = unzipSync(await download(page, '#zip', '.zip'))
  assert.deepEqual(JSON.parse(strFromU8(zip['gallery.json'])), json)
  assert.equal(zip[entry.path].length, size)
  console.log('已验证拖动、缩放、旋转、说明编辑、JSON 及 ZIP 内的配置和图片')

  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 })
  await ready(page)
  assert.equal((await inspect(page)).photos, count + 1)
  const restored = (await goToMonth(page, month)).find((f) => f.id === added.id)
  assert.equal(restored?.caption, caption)
  assert.ok(Math.hypot(restored.x - added.x - 17, restored.y - added.y - 12) < 3, '刷新后相框位置不正确')
  await page.locator('#edit').click()
  await page.mouse.click(restored.x, restored.y)
  await page.keyboard.press('Delete')
  await page.waitForFunction((n) => window.galleryCheck().photos === n, count)
  const removed = await stored(page, added.id)
  assert.equal(removed.entry, undefined)
  assert.equal(removed.size, undefined)
  console.log('已验证刷新后的图片、说明和位置，以及删除时清理 IndexedDB 图片和记录')
}

try {
  const page = await open()
  const { frames, ...summary } = await inspect(page)
  console.log('展厅', summary)
  assert.equal(summary.panels, 12)
  assert.equal(summary.titles, 12)
  assert.ok(summary.colliders >= 18)
  assert.ok(summary.photos >= 2, '请使用默认占位图或至少在 1 月放入两张照片')
  for (let i = 1; i <= 12; i++) assert.ok(await page.locator('[data-month="' + i + '"]').count())
  await shot(page, 'entrance')
  const january = await goToMonth(page, 1)
  assert.ok(january.length >= 2, '请使用默认占位图或至少在 1 月放入两张照片')
  await shot(page, 'month')
  await view(page, january[0])
  await edit(page, january, summary.photos)
  await page.context().close()

  const mobile = await open(true)
  assert.equal((await inspect(mobile)).photos, summary.photos)
  await shot(mobile, 'mobile')
  await mobile.context().close()
  assert.deepEqual(errors, [], '浏览器出现运行错误')
  assert.deepEqual([...external], [], '页面请求了外部资源')
  console.log('桌面和手机截图位于', output, '，无控制台错误或外部请求')
} finally {
  await browser.close()
  await dev?.close()
  if (errors.length) console.error('浏览器错误', errors)
  if (external.size) console.error('外部请求', [...external])
}
