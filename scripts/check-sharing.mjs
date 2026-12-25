// 在隔离的临时数据目录与本地真实服务器上检查：本机登录、管理员口令、离线传送与发布、访客只读、版本冲突。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createLocalStore } from '../server/local-store.mjs'
import { createGalleryServer } from '../server/server.mjs'

const password = 'test-pass-2026'
const tempRoot = mkdtempSync(join(tmpdir(), 'gallery-share-'))
mkdirSync('test-results', { recursive: true })
const servers = []
const startServer = async ({ trustLocal = false } = {}) => {
  const dataDir = join(tempRoot, 'srv-' + servers.length)
  const app = createGalleryServer({
    dataDir,
    htmlPath: resolve('dist/index.html'),
    rawStore: createLocalStore(join(dataDir, 'gallery')),
    adminPassword: password,
    trustLocal,
  })
  await new Promise((done) => app.server.listen(0, '127.0.0.1', done))
  const entry = {
    ...app,
    origin: 'http://127.0.0.1:' + app.server.address().port,
    dataDir,
  }
  servers.push(entry)
  return entry
}
const imageCount = (server) => {
  const dir = join(server.dataDir, 'gallery', 'images')
  return existsSync(dir) ? readdirSync(dir).length : 0
}

try {
  // ---------- 登录与写入权限 ----------
  const owner = await startServer({ trustLocal: false })
  const origin = owner.origin
  let response = await fetch(origin + '/edit')
  let page = await response.text()
  assert.equal(response.status, 200)
  assert.ok(!page.includes('data-gallery="edit"'), '未登录不应返回管理页')
  assert.ok(page.includes('id="password"'), '未登录应显示口令登录页')

  const jsonHeaders = { origin, 'x-gallery-action': 'publish', 'content-type': 'application/json' }
  response = await fetch(origin + '/api/gallery', {
    method: 'PUT',
    headers: jsonHeaders,
    body: JSON.stringify({ version: '', photos: [] }),
  })
  assert.equal(response.status, 403)

  response = await fetch(origin + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password: 'wrong-password', next: '/edit' }),
    redirect: 'manual',
  })
  assert.equal(response.status, 401)
  assert.ok((await response.text()).includes('口令不正确'))

  response = await fetch(origin + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ password, next: '/edit' }),
    redirect: 'manual',
  })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/edit')
  const cookie = String(response.headers.get('set-cookie')).split(';')[0]
  assert.match(cookie, /^gallery_admin=\d+\.[a-f0-9]{64}$/)

  response = await fetch(origin + '/edit', { headers: { cookie } })
  page = await response.text()
  assert.ok(page.includes('data-gallery="edit"'), '登录后应返回管理页')
  const injectedAt = page.indexOf('id="galleryAddresses"')
  assert.ok(
    injectedAt > page.lastIndexOf('</style>') && injectedAt < page.lastIndexOf('</head>'),
    '注入的管理页脚本应位于文档真正的 </head> 之前',
  )

  // 带会话但跨站、或缺少自定义请求头的写入仍被拒绝。
  response = await fetch(origin + '/api/gallery', {
    method: 'PUT',
    headers: { ...jsonHeaders, cookie, origin: 'https://other.invalid' },
    body: JSON.stringify({ version: '', photos: [] }),
  })
  assert.equal(response.status, 403)
  response = await fetch(origin + '/api/gallery', {
    method: 'PUT',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ version: '', photos: [] }),
  })
  assert.equal(response.status, 403)

  // 一次性口令链接、错误口令与退出登录。
  response = await fetch(origin + '/edit?key=' + encodeURIComponent(password), { redirect: 'manual' })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/edit')
  assert.match(String(response.headers.get('set-cookie')), /gallery_admin=/)
  response = await fetch(origin + '/edit?key=wrong', { redirect: 'manual' })
  assert.equal(response.status, 401)
  response = await fetch(origin + '/logout', { headers: { cookie }, redirect: 'manual' })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/')
  assert.match(String(response.headers.get('set-cookie')), /Max-Age=0/)

  // 本机登录：同一台设备用 localhost 打开管理页免口令。
  const localServer = await startServer({ trustLocal: true })
  response = await fetch(localServer.origin + '/edit')
  page = await response.text()
  assert.ok(page.includes('data-gallery="edit"'), '本机应免口令进入管理页')
  response = await fetch(localServer.origin + '/api/gallery', {
    method: 'PUT',
    headers: { origin: localServer.origin, 'x-gallery-action': 'publish', 'content-type': 'application/json' },
    body: JSON.stringify({ version: '', photos: [] }),
  })
  assert.equal(response.status, 200)
  assert.deepEqual(
    (await (await fetch(localServer.origin + '/api/gallery')).json()).photos,
    [],
  )
  // 经内网穿透 / 反向代理转发进来的请求，即使来自回环地址也不享受本机免口令。
  response = await fetch(localServer.origin + '/edit', {
    headers: { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-host': 'demo.cpolar.top' },
  })
  page = await response.text()
  assert.ok(!page.includes('data-gallery="edit"'), '转发请求不应免口令进入管理页')
  assert.ok(page.includes('id="password"'))
  response = await fetch(localServer.origin + '/api/gallery', {
    method: 'PUT',
    headers: {
      origin: localServer.origin,
      'x-gallery-action': 'publish',
      'x-forwarded-for': '203.0.113.9',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ version: '', photos: [] }),
  })
  assert.equal(response.status, 403)
  console.log('未登录、错误口令、跨站写入均被拒绝；口令登录、一次性链接、退出与本机免口令通过（穿透转发不享免口令）')

  // ---------- 浏览器：离线版 → 登录管理页 → 发布 → 访客 ----------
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
  const create = async () => {
    const context = await browser.newContext({
      viewport: { width: 1400, height: 900 },
      locale: 'zh-CN',
      serviceWorkers: 'block',
    })
    context.on('page', (p) => {
      p.on('pageerror', (error) => errors.push(String(error)))
      p.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })
    })
    context.on('request', (request) => {
      const url = request.url()
      if (/^https?:/.test(url) && !url.startsWith(origin + '/')) errors.push(url)
    })
    // 测试环境无法操作系统「另存为」窗口，禁用后走普通下载兜底路径。
    await context.addInitScript(() => {
      try {
        Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true })
      } catch {
        // 忽略
      }
    })
    return context.newPage()
  }
  const ready = async (p) => {
    await p.waitForFunction(() => window.galleryCheck && !window.galleryCheck().flying, undefined, {
      timeout: 90000,
    })
    await p.waitForTimeout(400)
  }
  const inspect = (p) => p.evaluate(() => window.galleryCheck().frames)
  const shot = (p, name) => p.screenshot({ path: 'test-results/' + name + '.png' })
  const openSiteDialog = async (p) => {
    if (!(await p.isVisible('#publishSite'))) await p.click('#edit')
    await p.click('#publishSite')
  }
  const publish = async (p) => {
    await openSiteDialog(p)
    await p.click('#commit')
    await p
      .waitForFunction(() => document.querySelector('#shareTitle').textContent === '展厅已发布', undefined, {
        timeout: 30000,
      })
      .catch(async (error) => {
        console.error(await p.innerText('#shareDialog'))
        throw error
      })
    await p.click('#closeShare')
  }
  try {
    const local = await create()
    await local.goto(pathToFileURL(resolve('dist/index.html')).href)
    await ready(local)
    await local.click('[data-month="6"]')
    await ready(local)
    await local.click('#edit')
    const target = (await inspect(local)).filter((frame) => frame.month === 6)[5]
    await local.mouse.click(target.x, target.y)
    await local.click('#delete')
    const before = await inspect(local)
    await local.click('#arrange')
    await ready(local)
    const after = await inspect(local)
    assert.notDeepEqual(before, after)
    assert.deepEqual(
      before.filter((frame) => frame.month !== 6),
      after.filter((frame) => frame.month !== 6),
    )
    await local.locator('#note').waitFor({ state: 'hidden' })
    await shot(local, 'arrange')
    await local.click('#undoArrange')
    assert.ok(JSON.stringify(await inspect(local)) === JSON.stringify(before), '撤销不匹配')
    await local.selectOption('#arrangeScope', 'all')
    await local.click('#arrange')
    await local.waitForSelector('#arrange:enabled')
    const all = await inspect(local)
    assert.notDeepEqual(after, all)
    await local.reload()
    await ready(local)
    await local.click('[data-month="6"]')
    await ready(local)
    assert.ok(JSON.stringify(await inspect(local)) === JSON.stringify(all), '全馆重载不匹配')
    console.log('删除留空、单月排版、撤销、全馆排版及重载通过')

    const record = all.find((frame) => frame.month === 6)
    await local.mouse.click(record.x, record.y)
    await local.waitForSelector('#viewer[open]')
    const buffer = Buffer.from(
      await local.locator('#print canvas').evaluate((canvas) => canvas.toDataURL().split(',')[1]),
      'base64',
    )
    await local.click('#close')
    await ready(local)
    await local.setInputFiles('#bulkFiles', [{ name: '06-private.png', mimeType: 'image/png', buffer }])
    await local.waitForSelector('#samples')
    await local.click('#samples')
    await ready(local)
    await local.click('#edit')
    await local.click('#arrange')
    await ready(local)
    const [frame] = await inspect(local)
    await local.mouse.click(frame.x, frame.y)
    await local.selectOption('#shape', 'arch')
    await local.click('#inspect')
    await local.waitForSelector('#viewer[open]')
    await local.fill('#description', '六月的海')
    await local.fill('#storyBody', '天气很好。\n第一次拍下这里。')
    await local.click('#close')
    await ready(local)

    // 顶部「分享」按钮：直接生成离线展厅 HTML，不弹出地址窗口，不发任何网络请求。
    const waitingDownload = local.waitForEvent('download')
    await local.click('#share')
    const exported = await waitingDownload
    assert.equal(exported.suggestedFilename(), '年度回忆-离线展厅.html')
    assert.equal(await local.locator('#shareDialog[open]').count(), 0, '分享应直接生成 HTML')
    const offlineFile = join(tempRoot, 'offline-gallery.html')
    await exported.saveAs(offlineFile)
    const offlineContext = await browser.newContext({ viewport: { width: 1300, height: 850 }, locale: 'zh-CN' })
    await offlineContext.route(/^https?:/, (route) => {
      errors.push('离线展厅发起了网络请求 ' + route.request().url())
      return route.abort()
    })
    const offlinePage = await offlineContext.newPage()
    offlinePage.on('pageerror', (error) => errors.push(String(error)))
    offlinePage.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await offlinePage.goto(pathToFileURL(offlineFile).href)
    await ready(offlinePage)
    assert.equal(
      await offlinePage.locator('#brand b').innerText(),
      new Date().getFullYear() + '年度回忆',
      '离线展厅左上角标题应显示当前年份 + 年度回忆',
    )
    await offlinePage.click('[data-month="6"]')
    await ready(offlinePage)
    const exportedFrames = await inspect(offlinePage)
    assert.equal(exportedFrames.length, 1)
    assert.equal(exportedFrames[0].shape, 'arch')
    assert.equal(exportedFrames[0].caption, '六月的海')
    assert.equal(exportedFrames[0].story, '天气很好。\n第一次拍下这里。')
    for (const id of ['edit', 'quickImport', 'share', 'publishSite'])
      assert.equal(await offlinePage.isVisible('#' + id), false)
    await offlinePage.mouse.click(exportedFrames[0].x, exportedFrames[0].y)
    await offlinePage.waitForSelector('#viewer[open]')
    await shot(offlinePage, 'offline-share')
    await offlinePage.click('#close')
    await offlineContext.close()
    console.log('导出离线展厅为单个 HTML，无任何网络请求即可参观与读故事')

    // 浏览器支持「另存为」时优先弹出保存窗口，直接写入所选位置（这里用桩函数验证写入流程）。
    const pickerContext = await browser.newContext({ viewport: { width: 1300, height: 850 }, locale: 'zh-CN' })
    await pickerContext.addInitScript(() => {
      window.__saved = null
      window.__packingStarted = false
      const toBlob = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (...args) {
        window.__packingStarted = true
        return toBlob.apply(this, args)
      }
      window.showSaveFilePicker = async (options) => {
        window.__pickerOptions = options
        return {
          async createWritable() {
            // 模拟真实 Chrome：打包已经开始（用户手势已过期）后再创建写入流会被拒绝。
            if (window.__packingStarted)
              throw new DOMException(
                "Failed to execute 'createWritable' on 'FileSystemFileHandle': The request is not allowed by the user agent or the platform in the current context.",
                'NotAllowedError',
              )
            window.__writableReadyBeforePacking = true
            return {
              async write(blob) {
                window.__saved = {
                  size: blob.size,
                  type: blob.type,
                  closed: false,
                  afterPacking: window.__packingStarted,
                }
              },
              async close() {
                if (window.__saved) window.__saved.closed = true
              },
            }
          },
        }
      }
    })
    const pickerPage = await pickerContext.newPage()
    pickerPage.on('pageerror', (error) => errors.push(String(error)))
    await pickerPage.goto(pathToFileURL(resolve('dist/index.html')).href)
    await ready(pickerPage)
    const pixel = await pickerPage.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 64
      canvas.height = 48
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#b55a32'
      ctx.fillRect(0, 0, 64, 48)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await pickerPage.setInputFiles('#bulkFiles', [
      { name: '06-测试.png', mimeType: 'image/png', buffer: Buffer.from(pixel, 'base64') },
    ])
    await pickerPage.waitForFunction(
      () => window.galleryCheck().frames.some((f) => f.caption === '测试' && !f.id.startsWith('art:')),
      undefined,
      { timeout: 30000 },
    )
    await pickerPage.click('#share')
    await pickerPage.waitForFunction(() => window.__saved?.closed === true, undefined, { timeout: 30000 })
    const saved = await pickerPage.evaluate(() => ({
      saved: window.__saved,
      options: window.__pickerOptions,
      readyBeforePacking: window.__writableReadyBeforePacking === true,
      status: document.getElementById('note').textContent,
    }))
    assert.equal(saved.options.suggestedName, '年度回忆-离线展厅.html')
    assert.equal(saved.readyBeforePacking, true, '应在打包前立即创建写入流，避免用户手势过期')
    assert.equal(saved.saved.afterPacking, true, '写入应发生在打包完成后')
    assert.equal(saved.saved.type, 'text/html')
    assert.ok(saved.saved.size > 500000, '保存的离线展厅内容为空')
    assert.ok(saved.status.includes('已保存') && saved.status.includes('年度回忆-离线展厅.html'))
    await pickerContext.close()
    console.log('浏览器支持另存为时先创建写入流，打包完成后直接写入所选位置')

    // 「另存为」被浏览器拒绝或写入失败时，自动退回普通下载并显示中文提示，不把英文异常抛给用户。
    const fallbackContext = await browser.newContext({
      viewport: { width: 1300, height: 850 },
      locale: 'zh-CN',
      acceptDownloads: true,
    })
    await fallbackContext.addInitScript(() => {
      window.__mode = 'create-fail'
      window.__aborted = false
      window.showSaveFilePicker = async () => ({
        async createWritable() {
          if (window.__mode === 'create-fail')
            throw new DOMException(
              "Failed to execute 'createWritable' on 'FileSystemFileHandle': The request is not allowed by the user agent or the platform in the current context.",
              'NotAllowedError',
            )
          return {
            async write() {
              throw new DOMException('磁盘已满', 'QuotaExceededError')
            },
            async close() {},
            async abort() {
              window.__aborted = true
            },
          }
        },
      })
    })
    const fallbackPage = await fallbackContext.newPage()
    fallbackPage.on('pageerror', (error) => errors.push(String(error)))
    await fallbackPage.goto(pathToFileURL(resolve('dist/index.html')).href)
    await ready(fallbackPage)
    for (const mode of ['create-fail', 'write-fail']) {
      await fallbackPage.evaluate((value) => {
        window.__mode = value
        document.getElementById('note').textContent = ''
      }, mode)
      const waitingFallback = fallbackPage.waitForEvent('download', { timeout: 30000 })
      await fallbackPage.click('#share')
      const fallbackDownload = await waitingFallback
      assert.equal(fallbackDownload.suggestedFilename(), '年度回忆-离线展厅.html')
      assert.equal(await fallbackDownload.failure(), null)
      await fallbackDownload.delete()
      await fallbackPage.waitForFunction(
        () => {
          const note = document.getElementById('note').textContent
          return note.includes('年度回忆-离线展厅.html') && !note.includes('Failed to execute')
        },
        undefined,
        { timeout: 30000 },
      )
      const status = await fallbackPage.innerText('#note')
      if (mode === 'create-fail') assert.ok(status.includes('已开始下载'), status)
      else {
        assert.ok(status.includes('已改为下载'), status)
        assert.equal(await fallbackPage.evaluate(() => window.__aborted), true, '写入失败后应中止写入流')
      }
    }
    await fallbackContext.close()
    console.log('另存为被拒绝或写入失败时自动退回普通下载并给出中文提示')

    // 离线版未配置服务器地址：在「发布到网站」窗口里填写并连接。
    await openSiteDialog(local)
    await local.waitForSelector('#shareDialog[open]')
    await local.locator('#siteSetup').waitFor({ state: 'visible' })
    await local.fill('#siteInput', origin)
    await local.click('#saveSite')
    await local.waitForSelector('#addressBox:not([hidden])')
    assert.ok((await local.innerText('#address')).includes('127.0.0.1'))
    const opening = local.waitForEvent('popup')
    await local.click('#commit')
    const manage = await opening
    await manage.locator('#password').waitFor({ state: 'visible' })
    await manage.fill('#password', password)
    await manage.click('#loginButton')
    await ready(manage)
    await manage.waitForFunction(
      () => document.querySelector('#commit')?.textContent === '替换草稿并查看',
      undefined,
      { timeout: 45000 },
    )
    await manage.click('#commit')
    await manage.waitForFunction(() => window.galleryCheck?.().photos === 1, undefined, {
      timeout: 90000,
    })
    await ready(manage)
    assert.equal(imageCount(owner), 0, '未确认发布前不应上传照片')
    assert.equal((await inspect(manage))[0].shape, 'arch')
    console.log('离线版经管理员口令登录传送到管理页，未确认发布前没有上传任何照片')
    await publish(manage)

    // 127.0.0.1 打开的管理页：填写朋友能访问的地址后显示二维码，并可保存为 PNG。
    await openSiteDialog(manage)
    await manage.waitForSelector('#shareDialog[open]')
    await manage.locator('#shareSetup').waitFor({ state: 'visible' })
    // 服务器检测到的局域网 / 公网 IPv6 地址会作为选项列出，点一下即可生成二维码。
    const candidateCount = await manage.locator('#shareOptions button').count()
    assert.ok(candidateCount > 0, '管理页未列出检测到的本机地址')
    await manage.locator('#shareOptions button').first().click()
    await manage.waitForSelector('#qrPanel:not([hidden])')
    const chosen = await manage.evaluate(() => document.querySelector('#qrCanvas').dataset.url)
    assert.match(chosen, /^http:\/\/(\[[0-9a-f:]+\]|[.\d]+):\d+\/$/)
    await manage.click('#changeSite')
    await manage.locator('#shareSetup').waitFor({ state: 'visible' })
    await manage.fill('#shareInput', 'https://frames.example.cn')
    await manage.click('#saveShare')
    await manage.waitForSelector('#qrPanel:not([hidden])')
    assert.equal(await manage.innerText('#address'), 'frames.example.cn')
    const qr = await manage.evaluate(() => {
      const canvas = document.querySelector('#qrCanvas')
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let dark = 0
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 100) dark++
      return { url: canvas.dataset.url, width: canvas.width, dark }
    })
    assert.equal(qr.url, 'https://frames.example.cn/')
    assert.ok(qr.width >= 300 && qr.dark > 500, '二维码内容为空')
    const qrDownload = manage.waitForEvent('download')
    await manage.click('#saveQr')
    assert.equal((await qrDownload).suggestedFilename(), '年度回忆-二维码.png')
    await manage.click('#closeShare')
    await manage.click('#publishSite')
    await manage.waitForSelector('#qrPanel:not([hidden])')
    await manage.click('#closeShare')
    console.log('本机管理页填写分享地址后生成二维码并保存 PNG 通过')
    // 退出编辑模式，后续像普通访客一样点开照片看大图。
    await manage.click('#edit')

    const snapshot = await (await fetch(origin + '/api/gallery')).json()
    assert.equal(snapshot.photos.length, 1)
    assert.equal(snapshot.photos[0].caption, '六月的海')
    assert.ok(!JSON.stringify(snapshot).includes('private.png'))
    assert.equal(imageCount(owner), 1)
    response = await fetch(origin + '/api/gallery', {
      method: 'PUT',
      headers: { ...jsonHeaders, cookie },
      body: JSON.stringify({ version: '', photos: [] }),
    })
    assert.equal(response.status, 409)

    const guest = await create()
    await guest.goto(origin + '/')
    await ready(guest)
    for (const id of ['edit', 'quickImport', 'share', 'publishSite'])
      assert.equal(await guest.isVisible('#' + id), false)
    await guest.click('[data-month="6"]')
    await ready(guest)
    const [first] = await inspect(guest)
    assert.equal(first.shape, 'arch')
    assert.equal(first.story, '天气很好。\n第一次拍下这里。')
    await guest.mouse.click(first.x, first.y)
    await guest.waitForSelector('#viewer[open]')
    assert.equal(await guest.locator('#description').evaluate((node) => node.isContentEditable), false)
    assert.equal(await guest.locator('#storyBody').evaluate((node) => node.readOnly), true)
    await guest.click('#zoomIn')
    await shot(guest, 'guest-story')
    await guest.click('#close')

    // 触屏设备显示圆形移动摇杆：按住拖动可行走，松手停下；桌面版不显示。
    assert.equal(await guest.isVisible('#stick'), false)
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
    })
    const mobile = await mobileContext.newPage()
    mobile.on('pageerror', (error) => errors.push(String(error)))
    mobile.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await mobile.goto(origin + '/')
    await ready(mobile)
    assert.equal(await mobile.isVisible('#stick'), true, '手机版应显示移动摇杆')
    assert.equal(await mobile.isVisible('#hints'), false, '触屏版用摇杆替代文字按键提示')
    const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    const startPosition = await mobile.evaluate(() => window.galleryCheck().position)
    const stick = await mobile.locator('#stick').boundingBox()
    assert.ok(stick && stick.width >= 90, '摇杆尺寸异常')
    const centerX = stick.x + stick.width / 2
    const centerY = stick.y + stick.height / 2
    await mobile.mouse.move(centerX, centerY)
    await mobile.mouse.down()
    await mobile.mouse.move(centerX, centerY - 30, { steps: 4 })
    await mobile.waitForTimeout(800)
    const knobTransform = await mobile.evaluate(() => document.getElementById('stickKnob').style.transform)
    assert.ok(knobTransform.includes('translate'), '摇杆滑块未跟随手指')
    await mobile.mouse.up()
    const movedPosition = await mobile.evaluate(() => window.galleryCheck().position)
    assert.ok(distance(startPosition, movedPosition) > 0.3, '摇杆未能推动行走')
    assert.equal(await mobile.evaluate(() => document.getElementById('stickKnob').style.transform), '')
    await mobile.waitForTimeout(700)
    const restPosition = await mobile.evaluate(() => window.galleryCheck().position)
    await mobile.waitForTimeout(500)
    const stillPosition = await mobile.evaluate(() => window.galleryCheck().position)
    assert.ok(distance(restPosition, stillPosition) < 0.03, '松开摇杆后应停下')
    await mobile.click('[data-month="6"]')
    await ready(mobile)
    await shot(mobile, 'mobile-stick')
    await mobileContext.close()
    console.log('触屏圆形摇杆可控制行走并在松手后停下')

    await manage.click('[data-month="6"]')
    await ready(manage)
    const [owned] = await inspect(manage)
    await manage.mouse.click(owned.x, owned.y)
    await manage.waitForSelector('#viewer[open]')
    await manage.fill('#description', '第二版标题')
    await manage.click('#close')
    await ready(manage)
    assert.equal(
      (await (await fetch(origin + '/api/gallery')).json()).photos[0].caption,
      '六月的海',
    )
    await publish(manage)
    await guest.reload()
    await ready(guest)
    assert.equal((await inspect(guest))[0].caption, '第二版标题')

    // 发布后仍处于编辑模式，直接点选照片删除再发布。
    await manage.mouse.click(owned.x, owned.y)
    await manage.click('#delete')
    await publish(manage)
    assert.equal((await fetch(origin + '/api/images/' + snapshot.photos[0].file)).status, 404)
    await guest.reload()
    await ready(guest)
    assert.equal((await inspect(guest)).length, 0)

    await guest.goto(origin + '/edit')
    assert.equal(await guest.isVisible('#loginButton'), true, '访客打开管理页应只看到口令登录')
    assert.deepEqual(errors, [])
    console.log('独立访客只读、看图放大、同网址更新、版本冲突保护、删除后旧图失效通过')
  } finally {
    await browser.close()
  }
} finally {
  for (const server of servers) server.server.close()
  rmSync(tempRoot, { recursive: true, force: true })
}
