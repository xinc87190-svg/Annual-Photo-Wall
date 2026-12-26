// 在离线成品上发送真实的多点触控序列，覆盖触摸先后顺序和单指重按。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const { CHROME_PATH, PROGRAMFILES, LOCALAPPDATA } = process.env
const roots = [PROGRAMFILES, process.env['PROGRAMFILES(X86)'], LOCALAPPDATA].filter(Boolean)
const executablePath = CHROME_PATH || [
  ...roots.flatMap(root => [
    join(root, 'Google/Chrome/Application/chrome.exe'),
    join(root, 'Microsoft/Edge/Application/msedge.exe'),
  ]),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  chromium.executablePath(),
].find(existsSync)
assert(executablePath, '请通过 CHROME_PATH 指定 Chrome 或 Edge 的可执行文件')
const browser = await chromium.launch({
  executablePath, headless: true,
  args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})

try {
  const page = await browser.newPage({
    viewport: { width: 412, height: 850 },
    hasTouch: true, isMobile: true, locale: 'zh-CN',
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route(/^https?:/, route => route.abort())
  await page.goto(pathToFileURL(resolve(process.argv[2] || 'dist/index.html')).href)
  await page.waitForFunction(() => !!window.galleryCheck, null, { timeout: 60000 })
  await page.locator('#stick').waitFor()
  const cdp = await page.context().newCDPSession(page)
  const touch = async (type, ...touchPoints) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    // Chrome 会把滑动事件合并到下一帧，CDP 应答不代表画布已收到 pointermove。
    if (type === 'touchMove') {
      await page.evaluate(() => new Promise(done =>
        requestAnimationFrame(() => requestAnimationFrame(done))))
    }
  }
  const { x, y, width, height } = await page.locator('#stick').boundingBox()
  const left = { id: 1, x: x + width / 2, y: y + height / 2 }
  const forward = { ...left, y: left.y - 19 }
  const right = { id: 2, x: 242, y: 355 }
  const swipe = { ...right, x: 330 }
  assert.deepEqual(await page.evaluate(points =>
    points.map(p => document.elementFromPoint(p.x, p.y)?.closest('#scene,#stick')?.id),
    [left, right, swipe]), ['stick', 'scene', 'scene'], '测试手指未命中预期控件')

  const state = () => page.evaluate(() => {
    const { position, quaternion } = window.galleryCheck()
    const knob = document.getElementById('stickKnob')
    const shift = new DOMMatrixReadOnly(getComputedStyle(knob).transform)
    return { position, quaternion, displacement: Math.hypot(shift.e, shift.f) }
  })
  const positionDelta = (a, b) => Math.hypot(...a.position.map((v, i) => v - b.position[i]))
  const angleDelta = (a, b) => {
    const dot = a.quaternion.reduce((sum, v, i) => sum + v * b.quaternion[i], 0)
    return 2 * Math.acos(Math.min(1, Math.abs(dot)))
  }
  const moved = async (before, label) => {
    const start = Date.now()
    let after
    do {
      await page.waitForTimeout(80)
      after = await state()
    } while (positionDelta(before, after) < 0.12 && Date.now() - start < 5000)
    assert(positionDelta(before, after) >= 0.12, label + '，摇杆未移动相机')
    return after
  }
  const still = async label => {
    await page.waitForTimeout(650) // 松杆后允许相机阻尼衰减
    const a = await state()
    assert(a.displacement < 0.1, label + '，摇杆未归中')
    await page.waitForTimeout(240)
    const b = await state()
    assert(positionDelta(a, b) < 0.025, label + '，松开后仍在行走')
    assert(angleDelta(a, b) < 0.001, label + '，松开后仍在旋转')
  }
  const entrance = await state()
  assert(entrance.quaternion?.length === 4, '请先构建含 galleryCheck().quaternion 的离线版')
  async function reset() {
    await page.evaluate(() => document.getElementById('home').click())
    await page.waitForFunction(() => !window.galleryCheck().flying)
    assert(positionDelta(entrance, await state()) < 0.01, '未回到入口')
  }
  for (const moveFirst of [true, false]) {
    const label = moveFirst ? '先摇杆再转向' : '先转向再摇杆'
    await reset()
    if (moveFirst) {
      await touch('touchStart', left)
      await touch('touchMove', forward)
      await touch('touchStart', forward, right)
    } else {
      await touch('touchStart', right)
      await touch('touchMove', { ...right, x: right.x - 35 })
      await touch('touchStart', { ...right, x: right.x - 35 }, left)
    }
    const before = await state()
    await touch('touchMove', forward, swipe)
    const after = await moved(before, label)
    assert(after.displacement > 10, label + '，摇杆丢失按压')
    assert(angleDelta(before, after) > 0.12, label + '，视角没有转动')

    // CDP touchEnd 带单个点时只抬起指定 id，另一根手指必须独立保持。
    if (moveFirst) {
      const extra = { id: 8, x: 208, y: 486 }
      await touch('touchStart', forward, swipe, extra)
      const extraDrag = { ...extra, x: 301 }
      await touch('touchMove', forward, swipe, extraDrag)
      await touch('touchEnd', extraDrag)
      assert(angleDelta(after, await state()) < 0.001, '第三指抢走了转向手势')
      await touch('touchEnd', swipe)
      const released = await state()
      const walking = await moved(released, '松开右指后')
      assert(angleDelta(released, walking) < 0.001, '松开右指后视角改变')
      const repeat = { ...right, id: 3 }
      await touch('touchStart', forward, repeat)
      await touch('touchMove', forward, { ...repeat, x: swipe.x })
      assert(angleDelta(walking, await state()) > 0.12, '左指持续按住时右指不能再次转向')
    } else {
      await touch('touchEnd', forward)
      const released = await state()
      assert(released.displacement < 0.1, '松开左指后摇杆未归中')
      await touch('touchMove', right)
      assert(angleDelta(released, await state()) > 0.12, '松开左指后不能转向')
      const repeat = { ...left, id: 4 }
      await touch('touchStart', right, repeat)
      const looking = await state()
      await touch('touchMove', right, { ...repeat, y: forward.y })
      const walking = await moved(looking, '右指持续按住时左指重按')
      assert(angleDelta(looking, walking) < 0.001, '摇杆拖动影响视角')
    }
    await touch('touchEnd')
    await still(label)
    console.log('通过', label, '及松开第二指后重新操作')
  }

  for (const interrupt of ['touchCancel', 'blur']) {
    await reset()
    await touch('touchStart', left)
    await touch('touchStart', left, right)
    await touch('touchMove', forward, swipe)
    if (interrupt === 'touchCancel') {
      await touch('touchCancel')
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      const lost = await state()
      await touch('touchMove', left, right)
      assert(angleDelta(lost, await state()) < 0.001, '失焦后旧指针仍可转向')
      await touch('touchEnd')
    }
    await still(interrupt)
    const start = await state()
    await touch('touchStart', left)
    await touch('touchStart', left, right)
    await touch('touchMove', forward, swipe)
    const end = await moved(start, interrupt + ' 后重新开始')
    assert(angleDelta(start, end) > 0.12, interrupt + ' 后无法恢复转向')
    await touch('touchEnd')
    console.log('通过', interrupt, '中断复位和恢复')
  }
  // 时空隧道同样允许一手持续前进，另一手环顾。
  await page.evaluate(() => document.getElementById('tunnel').click())
  await page.locator('#forward').waitFor()
  const button = await page.locator('#forward').boundingBox()
  const go = { id: 21, x: button.x + button.width / 2, y: button.y + button.height / 2 }
  const progress = () => page.evaluate(() => window.galleryCheck().progress)
  const start = await progress()
  const initial = await state()
  await touch('touchStart', go)
  await touch('touchStart', go, right)
  await touch('touchMove', go, swipe)
  await page.waitForFunction(p => window.galleryCheck().progress > p + 0.001, start)
  assert(angleDelta(initial, await state()) > 0.09, '按住隧道前进键时不能转向')
  await touch('touchEnd', swipe)
  const keepGoing = await progress()
  await page.waitForFunction(p => window.galleryCheck().progress > p + 0.001, keepGoing)
  await touch('touchEnd')
  console.log('通过 隧道前进与转向')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
