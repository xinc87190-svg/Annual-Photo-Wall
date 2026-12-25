// 先 npm run build，再执行 node scripts/check-v2.mjs [页面 URL] [截图目录]
// Chromium 的临时上下文与用户的浏览器资料分离。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { unzipSync, strFromU8 } from 'fflate'

const url = new URL(process.argv[2] || pathToFileURL(resolve('dist/index.html')))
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
const viewport = { width: 1600, height: 960 }
const page = await browser.newPage({
  viewport,
  locale: 'zh-CN',
  acceptDownloads: true,
  deviceScaleFactor: 1,
})
const errors = []
page.on('pageerror', (error) => errors.push(String(error)))
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text())
})
await page.route(/^https?:/, (route) => {
  if (new URL(route.request().url()).origin === url.origin) return route.continue()
  errors.push('外部请求 ' + route.request().url())
  return route.abort()
})
const el = (selector) => page.locator(selector)
const inspect = () => page.evaluate(() => window.galleryCheck())
const waitFor = (fn, arg) => page.waitForFunction(fn, arg, { polling: 120, timeout: 45000 })
const visible = (frame) =>
  frame.x > 0 && frame.x < viewport.width && frame.y > 0 && frame.y < viewport.height
async function settle() {
  await waitFor(() => !window.galleryCheck().flying)
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
}
async function ready() {
  await page.waitForFunction(() => typeof window.galleryCheck === 'function', undefined, {
    timeout: 90000,
  })
  await el('#loading').waitFor({ state: 'hidden' })
  await settle()
}
async function reload() {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 })
  await ready()
}
async function shot(name) {
  await page.mouse.move(2, 2)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(360)
  await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
}
async function month(m) {
  await el('[data-month="' + m + '"]').click()
  await settle()
  const frames = (await inspect()).frames.filter((f) => f.month === m)
  assert.ok(frames.length && frames.every(visible), m + ' 月展板中的相框未全部进入视野')
  return frames
}
async function editMode(on) {
  const edit = el('#edit')
  if (((await edit.getAttribute('aria-pressed')) === 'true') !== on) await edit.click()
  assert.equal(await edit.getAttribute('aria-pressed'), String(on))
}
async function escapeViewer() {
  await page.keyboard.press('Escape')
  await el('#viewer').waitFor({ state: 'hidden' })
  await settle()
}

async function tunnelTest() {
  assert.equal((await inspect()).photos, 144, '请使用未添加初始照片的默认测试展览')
  await el('#tunnel').click()
  await waitFor(() => window.galleryCheck().tunnel)
  await el('#cruise').waitFor({ state: 'visible' })
  await settle()
  await shot('tunnel')
  const start = (await inspect()).progress
  await el('#cruise').click()
  await waitFor((p) => window.galleryCheck().progress > p, start)
  await el('#cruise').click()
  const next = (await inspect()).progress
  await page.keyboard.down('w')
  try {
    await waitFor((p) => window.galleryCheck().progress > p, next)
  } finally {
    await page.keyboard.up('w')
  }
  await el('#return').click()
  await waitFor(() => !window.galleryCheck().tunnel)
  await settle()
  console.log('已验证时空隧道、自动前进、W 键前进与返回展厅')
}

// 将展示用的程序插画作为 PNG 文件读回，测试与本地照片相同的文件选择流程。
async function fixture(frame, name) {
  await page.mouse.click(frame.x, frame.y)
  await el('#viewer #print canvas').waitFor({ state: 'visible' })
  await settle()
  const data = await el('#print canvas').evaluate((image) => image.toDataURL('image/png').split(',')[1])
  await escapeViewer()
  return { name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }
}

function comparePositions(before, after, removed) {
  const current = new Map(after.map((frame) => [frame.id, frame]))
  assert.equal(current.size, before.length - 1)
  assert.ok(!current.has(removed), '删除的照片重新出现')
  for (const frame of before) {
    if (frame.id === removed) continue
    const found = current.get(frame.id)
    assert.ok(found, frame.id + ' 缺失')
    const distance = Math.hypot(found.x - frame.x, found.y - frame.y)
    assert.ok(distance < 0.05, frame.id + ' 删除其他照片后移动了 ' + distance + ' 像素')
  }
}
async function deletionTest() {
  const before = await month(1)
  const target = before[1]
  await editMode(true)
  await page.mouse.click(target.x, target.y)
  await el('#delete').click()
  await waitFor((id) => !window.galleryCheck().frames.some((f) => f.id === id), target.id)
  await settle()
  comparePositions(
    before,
    (await inspect()).frames.filter((f) => f.month === 1),
    target.id,
  )
  await reload()
  comparePositions(before, await month(1), target.id)
  console.log('已验证 1 月第 2 张删除后其余 11 张坐标在原页面与刷新后均不变')
}
async function importTest(files) {
  await el('#quickImport').waitFor({ state: 'visible' })
  await el('#bulkFiles').setInputFiles(files)
  await waitFor(
    (n) => window.galleryCheck().frames.filter((f) => !f.id.startsWith('art:')).length === n,
    files.length,
  )
  await settle()
  const imported = (await inspect()).frames.filter((f) => !f.id.startsWith('art:'))
  assert.deepEqual(imported.map((f) => f.month).sort(), [6, 7])
  await el('#samples').click()
  await waitFor(() => !window.galleryCheck().frames.some((f) => f.id.startsWith('art:')))
  for (const m of [6, 7]) {
    const [frame] = await month(m)
    assert.equal(frame.id, imported.find((f) => f.month === m).id)
  }
  console.log('已验证一次选中两张文件，分别归入 6、7 月，隐藏示例后两张照片均可见')
  return (await inspect()).frames.find((f) => f.month === 7)
}

async function numberField(selector, n) {
  await el(selector).fill(String(n))
  await el(selector).blur()
  await settle()
}
async function frameTest(photo) {
  const current = async () => (await inspect()).frames.find((f) => f.id === photo.id)
  await editMode(true)
  await page.mouse.click(photo.x, photo.y)
  const shape = el('#shape')
  await shape.selectOption('round')
  assert.equal((await current()).shape, 'round')
  const oldWidth = (await current()).width
  await el('#size').evaluate(
    (input, value) => {
      input.value = String(value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    },
    oldWidth > 0.9 ? 76 : 96,
  )
  await settle()
  assert.ok(Math.abs((await current()).width - oldWidth) > 0.01, '大小滑块没有改变相框宽度')
  await shape.selectOption('heart')
  await numberField('#widthCm', 98)
  const heart = await current()
  assert.equal(heart.shape, 'heart')
  assert.ok(Math.abs(heart.width - 0.98) < 0.001)
  await el('#note').waitFor({ state: 'hidden' })
  await shot('edit')
  const lock = el('#lock')
  assert.equal(await lock.getAttribute('aria-pressed'), 'true')
  await lock.click()
  await numberField('#widthCm', 86)
  await numberField('#heightCm', 54)
  const custom = await current()
  assert.ok(
    Math.abs(custom.width - 0.86) < 0.001 && Math.abs(custom.height - 0.54) < 0.001,
    '解锁后没有保留独立宽高',
  )
  console.log('已验证圆形、心形、尺寸滑块和手动设置 86 × 54 厘米')
  return custom
}

const caption = '七月，湖上有风'
const story =
  '那天我们赶上了最后一班渡船。\n\n岸上的树越退越远，风把水面吹出一道道细纹。你指着远处的白帆说，等下次来，我们也去学开船吧。\n\n我按下快门，想把这句话一起带回家。'
async function storyTest(photo) {
  await el('#inspect').click()
  await el('#viewer #print canvas').waitFor({ state: 'visible' })
  await settle()
  await el('#description').fill(caption)
  await el('#storyBody').fill(story)
  await el('#storyBody').blur()
  await waitFor(
    ({ id, caption, story }) =>
      window
        .galleryCheck()
        .frames.some((f) => f.id === id && f.caption === caption && f.story === story),
    { id: photo.id, caption, story },
  )
  await waitFor(() => document.querySelector('#saveStatus').textContent !== '正在保存…')
  assert.ok(!(await el('#saveStatus').innerText()).includes('失败'))
  await shot('story')
  const level = async () => parseFloat(await el('#zoomLevel').textContent())
  const initial = await level()
  await el('#zoomIn').click()
  assert.ok((await level()) > initial, '放大后倍率未增加')
  await el('#zoomReset').click()
  assert.equal(await level(), initial)
  await el('#print').dblclick()
  assert.ok((await level()) > initial, '双击后未放大')
  await escapeViewer()
  assert.equal(await el('#edit').getAttribute('aria-pressed'), 'true')
  const [download] = await Promise.all([page.waitForEvent('download'), el('#zip').click()])
  assert.equal(await download.failure(), null)
  const archive = unzipSync(await readFile(await download.path()))
  await download.delete()
  const saved = JSON.parse(strFromU8(archive['gallery.json'])).photos.find((f) => f.id === photo.id)
  assert.equal(saved.story, story)
  assert.equal(saved.caption, caption)
  assert.equal(saved.shape, photo.shape)
  assert.ok(archive[saved.path]?.length > 0, 'ZIP 中没有照片原图')
  await reload()
  const restored = (await month(7)).find((f) => f.id === photo.id)
  assert.equal(restored.caption, caption)
  assert.equal(restored.story, story)
  assert.equal(restored.shape, photo.shape)
  assert.ok(
    Math.abs(restored.width - photo.width) < 0.001 && Math.abs(restored.height - photo.height) < 0.001,
  )
  console.log('已验证照片标题、正文编辑、二次缩放、ZIP 内容与刷新后恢复文字和尺寸')
}

try {
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 90000 })
  await ready()
  assert.equal(
    await el('#brand b').innerText(),
    new Date().getFullYear() + '年度回忆',
    '左上角标题应显示当前年份 + 年度回忆',
  )
  await tunnelTest()
  const january = await month(1)
  const files = [await fixture(january[7], '06-海风.png'), await fixture(january[3], '07-湖上有风.png')]
  await deletionTest()
  const added = await importTest(files)
  await storyTest(await frameTest(added))
  assert.deepEqual(errors, [], '浏览器报告错误或外部请求')
  console.log('新版交互检查通过，截图已保存至', output)
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
