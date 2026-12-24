// npm run build 后执行 node scripts/check-recovery.mjs。所有请求都在隔离的浏览器中拦截。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const origin = 'https://memory.invalid'
const shell = readFileSync('dist/index.html', 'utf8').replace(
  '<html lang="zh-CN"',
  '<html data-gallery="edit" lang="zh-CN"',
)
assert.ok(shell.includes('data-gallery="edit"'), '未找到编辑器入口')
const usable = {
  id: 'print:0',
  file: 'a'.repeat(64) + '.jpg',
  month: 6,
  caption: '云端六月',
  story: '初始版本',
  date: '2026-06-01',
  style: 'white',
  shape: 'natural',
  placement: { x: 0, y: 0, width: 0.65, rotation: 0 },
}
const missing = {
  ...usable,
  file: 'b'.repeat(64) + '.jpg',
  id: 'print:1',
  month: 7,
  caption: '暂时缺失',
}
const browser = await chromium.launch({
  executablePath: [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    chromium.executablePath(),
  ].find((f) => f && existsSync(f)),
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})

async function launch({ partial = false, blockStorage = false, embedded = false } = {}) {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1200, height: 800 },
    locale: 'zh-CN',
  })
  if (blockStorage) {
    await context.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', {
        get() {
          throw new DOMException('测试环境禁用了 IndexedDB', 'SecurityError')
        },
      })
    })
  }
  const page = await context.newPage()
  const fixture = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 360
    canvas.height = 240
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#689aaf'
    ctx.fillRect(0, 0, 360, 240)
    ctx.fillStyle = '#f0ce9f'
    ctx.fillRect(0, 160, 360, 80)
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  const record = { version: 'v1', photos: partial ? [usable, missing] : [usable] }
  // 单文件里的 JS 字符串也包含 "</head>"，要插到文档最后一个 </head> 前。
  const headEnd = shell.lastIndexOf('</head>')
  const html = embedded
    ? shell.slice(0, headEnd) +
      '<script type="application/json" id="initialGallery">' +
      JSON.stringify(record) +
      '</script>' +
      shell.slice(headEnd)
    : shell
  const state = { offline: false, manifestRequests: 0, failedImages: 0, errors: [] }
  page.on('pageerror', (error) => state.errors.push(error.message))
  await context.route(/^https?:/, (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin || req.method() !== 'GET') {
      state.errors.push(req.method() + ' ' + req.url())
      return route.abort()
    }
    if (url.pathname === '/edit')
      return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' })
    if (url.pathname === '/api/gallery') state.manifestRequests++
    if (state.offline) return route.abort('internetdisconnected')
    if (url.pathname === '/api/gallery') return route.fulfill({ json: record })
    if (url.pathname === '/api/images/' + usable.file)
      return route.fulfill({ body: Buffer.from(fixture, 'base64'), contentType: 'image/jpeg' })
    if (url.pathname === '/api/images/' + missing.file) state.failedImages++
    else state.errors.push('意外请求 ' + req.url())
    return route.fulfill({ status: 404 })
  })
  await page.goto(origin + '/edit', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await ready(page)
  return { page, state, context }
}

async function ready(page) {
  await page.waitForFunction(() => window.galleryCheck && !window.galleryCheck().flying, undefined, {
    timeout: 60000,
  })
  assert.equal(await page.isVisible('#loading'), false)
  const frames = await page.evaluate(() => window.galleryCheck().frames)
  const match = frames.find((f) => f.caption === '云端六月' && f.month === 6)
  assert.ok(match, '正常照片未上墙')
  return match
}

async function edit(page, value) {
  await page.click('[data-month="6"]')
  const p = await ready(page)
  await page.mouse.click(p.x, p.y)
  await page.waitForSelector('#viewer[open]')
  await page.fill('#storyBody', value)
  await page.waitForFunction(() => document.querySelector('#saveStatus').textContent.includes('已保存'))
  await page.click('#close')
  await ready(page)
}

try {
  {
    const { page, state, context } = await launch()
    await edit(page, '尚未发布的本机故事')
    state.offline = true
    await page.reload({ waitUntil: 'domcontentloaded' })
    assert.equal((await ready(page)).story, '尚未发布的本机故事')
    await edit(page, '断网后继续写')
    await page.reload({ waitUntil: 'domcontentloaded' })
    assert.equal((await ready(page)).story, '断网后继续写')
    assert.deepEqual(state.errors, [])
    await context.close()
    console.log('清单和图片接口断开后仍能读取、编辑和刷新本机草稿')
  }
  {
    const { page, state, context } = await launch({ partial: true })
    assert.ok(state.failedImages > 0)
    assert.equal((await ready(page)).story, usable.story)
    await page.click('#edit')
    const publish = page.locator('#publishSite')
    if ((await publish.isVisible()) && (await publish.isEnabled())) {
      await publish.click()
      await page.waitForFunction(() => !document.querySelector('#closeShare:disabled'))
      const commit = page.locator('#commit')
      assert.ok(!(await commit.isVisible()) || (await commit.isDisabled()), '缺图时仍可覆盖线上版本')
    }
    assert.deepEqual(state.errors, [])
    await context.close()
    console.log('首次打开时单张照片 404，其他照片可见且不允许发布残缺展厅')
  }
  {
    const { page, state, context } = await launch({ blockStorage: true, embedded: true })
    assert.equal((await ready(page)).story, usable.story)
    assert.equal(state.manifestRequests, 0, '已有初始清单，仍请求清单接口')
    assert.deepEqual(state.errors, [])
    await context.close()
    console.log('禁用 IndexedDB 时仍能展示云端照片，有嵌入清单时无需再次请求清单')
  }
} finally {
  await browser.close()
}
