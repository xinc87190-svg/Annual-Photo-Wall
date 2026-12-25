// 验证 S3 兼容存储：AWS SigV4 官方测试向量 + 本地模拟 S3 服务上的读写与发布流程。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { createS3Store, signV4 } from '../server/s3-store.mjs'
import { createGallery } from '../server/store.mjs'

// AWS Signature Version 4 文档「Example: GET Object」的已知结果。
const vector = signV4({
  method: 'GET',
  host: 'examplebucket.s3.amazonaws.com',
  path: '/test.txt',
  headers: { range: 'bytes=0-9' },
  payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  region: 'us-east-1',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  date: new Date('2013-05-24T00:00:00Z'),
})
assert.equal(vector['x-amz-date'], '20130524T000000Z')
assert.equal(
  vector.authorization,
  'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,' +
    'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,' +
    'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
)
console.log('SigV4 签名与 AWS 官方 GET Object 示例一致')

// 本地模拟一个最小的路径风格 S3 服务，核对请求格式、内容哈希与读写结果。
const objects = new Map()
const seen = []
const problems = []
const fake = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks)
  const url = new URL(req.url, 'http://' + req.headers.host)
  const auth = String(req.headers.authorization || '')
  seen.push({
    method: req.method,
    path: url.pathname,
    contentType: req.headers['content-type'],
    body,
  })
  if (req.headers['x-amz-content-sha256'] !== createHash('sha256').update(body).digest('hex'))
    problems.push('内容哈希不匹配 ' + req.method + ' ' + url.pathname)
  if (
    !/^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/cn-south-1\/s3\/aws4_request,SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=[a-f0-9]{64}$/.test(
      auth,
    )
  )
    problems.push('签名头格式不符 ' + req.method + ' ' + url.pathname)
  if (!req.headers['x-amz-date']) problems.push('缺少 x-amz-date')
  const prefix = '/my-bucket/annual-memories/'
  if (!url.pathname.startsWith(prefix)) {
    res.writeHead(404)
    return res.end('NoSuchBucket')
  }
  const key = url.pathname.slice(prefix.length)
  if (req.method === 'PUT') {
    objects.set(key, body)
    res.writeHead(200)
    return res.end()
  }
  if (req.method === 'GET') {
    if (!objects.has(key)) {
      res.writeHead(404)
      return res.end('NoSuchKey')
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' })
    return res.end(objects.get(key))
  }
  if (req.method === 'DELETE') {
    objects.delete(key)
    res.writeHead(204)
    return res.end()
  }
  res.writeHead(405)
  res.end()
})
await new Promise((done) => fake.listen(0, '127.0.0.1', done))
try {
  const store = createS3Store({
    endpoint: 'http://127.0.0.1:' + fake.address().port,
    region: 'cn-south-1',
    bucket: 'my-bucket',
    accessKeyId: 'AK',
    secretAccessKey: 'SK',
    prefix: 'annual-memories/',
  })
  const gallery = createGallery(store)
  assert.deepEqual(await gallery.snapshot(), { version: '', photos: null, audio: null })

  const jpeg = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1])
  const { file } = await gallery.saveImage(jpeg)
  assert.match(file, /^[a-f0-9]{64}\.jpg$/)
  assert.ok(objects.has('images/' + file), '图片未写入对象存储')

  const wav = new Uint8Array(64)
  wav.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45], 0)
  const saved = await gallery.saveAudio(wav)
  assert.match(saved.file, /^[a-f0-9]{64}\.wav$/)
  assert.equal(saved.type, 'audio/wav')
  assert.ok(objects.has('audio/' + saved.file), '音频未写入对象存储')
  await assert.rejects(() => gallery.saveAudio(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])), {
    status: 400,
  })

  // 动态照片视频：按文件头识别 MP4 / WebM，非法内容被拒绝。
  const mp4 = new Uint8Array(64)
  mp4.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 0)
  const clip = await gallery.saveMotion(mp4)
  assert.match(clip.file, /^[a-f0-9]{64}\.mp4$/)
  assert.equal(clip.type, 'video/mp4')
  assert.ok(objects.has('motion/' + clip.file), '动态视频未写入对象存储')
  const webm = new Uint8Array(64)
  webm.set([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01], 0)
  webm.set(Buffer.from('webm'), 24)
  const webmClip = await gallery.saveMotion(webm)
  assert.match(webmClip.file, /^[a-f0-9]{64}\.webm$/)
  assert.equal(webmClip.type, 'video/webm')
  const mkv = new Uint8Array(128)
  mkv.set([0x1a, 0x45, 0xdf, 0xa3], 0)
  mkv.set(Buffer.from('matroska'), 24)
  const mkvClip = await gallery.saveMotion(mkv)
  assert.match(mkvClip.file, /^[a-f0-9]{64}\.mkv$/)
  assert.equal(mkvClip.type, 'video/x-matroska')
  const threeGp = new Uint8Array(64)
  threeGp.set([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70], 0)
  threeGp.set(Buffer.from('3gp6'), 8)
  const threeGpClip = await gallery.saveMotion(threeGp)
  assert.match(threeGpClip.file, /^[a-f0-9]{64}\.3gp$/)
  assert.equal(threeGpClip.type, 'video/3gpp')
  await assert.rejects(() => gallery.saveMotion(new Uint8Array(32).fill(1)), { status: 400 })

  const record = {
    month: 6,
    caption: 'S3 六月',
    story: '对象存储里的故事',
    date: '2026-06-01',
    shape: 'natural',
    style: 'white',
    placement: { x: 0.1, y: 0, rotation: 0, width: 0.6 },
    file,
    motion: clip,
  }
  const audio = { file: saved.file, name: '夜曲', type: 'audio/wav' }
  const published = await gallery.publish({ version: '', photos: [record], audio })
  assert.match(published.version, /^[a-f0-9]{24}$/)
  const snapshot = await gallery.snapshot()
  assert.equal(snapshot.version, published.version)
  assert.equal(snapshot.photos.length, 1)
  assert.equal(snapshot.photos[0].id, 'print:0')
  assert.deepEqual(snapshot.photos[0].motion, clip)
  assert.deepEqual(snapshot.audio, audio)
  assert.deepEqual(await gallery.image(file), jpeg)
  assert.equal(await gallery.image('f'.repeat(64) + '.jpg'), null)
  const audioResult = await gallery.audioFile(saved.file)
  assert.deepEqual(new Uint8Array(audioResult.bytes), wav)
  assert.equal(audioResult.type, 'audio/wav')
  assert.equal(await gallery.audioFile('e'.repeat(64) + '.wav'), null)
  const motionResult = await gallery.motionFile(clip.file)
  assert.deepEqual(new Uint8Array(motionResult.bytes), mp4)
  assert.equal(motionResult.type, 'video/mp4')
  assert.equal(await gallery.motionFile(webmClip.file), null, '未被清单引用的视频不应可读')
  assert.equal(await gallery.motionFile('e'.repeat(64) + '.mp4'), null)

  await assert.rejects(() => gallery.publish({ version: '', photos: [] }), { status: 409 })
  // 清单引用非法视频路径时整次发布被拒绝。
  await assert.rejects(
    () =>
      gallery.publish({
        version: published.version,
        photos: [{ ...record, motion: { file: '../secret.mp4', type: 'video/mp4' } }],
        audio,
      }),
    { status: 400 },
  )
  // 移除音乐：旧音频从对象存储清理，照片与动态视频保留。
  const removed = await gallery.publish({ version: published.version, photos: [record], audio: null })
  assert.equal((await gallery.snapshot()).audio, null)
  assert.equal(await gallery.audioFile(saved.file), null)
  await new Promise((done) => setTimeout(done, 80))
  assert.equal(objects.has('audio/' + saved.file), false, '下线音频未从对象存储删除')
  assert.ok(objects.has('images/' + file))
  assert.ok(objects.has('motion/' + clip.file))
  // 删除照片：图片、动态视频与清单更新。
  const cleared = await gallery.publish({ version: removed.version, photos: [], audio: null })
  assert.equal(cleared.version.length, 24)
  assert.equal(await gallery.image(file), null)
  assert.equal(await gallery.motionFile(clip.file), null)
  await new Promise((done) => setTimeout(done, 80))
  assert.equal(objects.has('images/' + file), false, '下线照片未从对象存储删除')
  assert.equal(objects.has('motion/' + clip.file), false, '下线的动态视频未从对象存储删除')

  const putImage = seen.find((item) => item.method === 'PUT' && item.path.includes('/images/'))
  assert.equal(putImage.path, '/my-bucket/annual-memories/images/' + file)
  assert.equal(putImage.contentType, 'image/jpeg')
  const putMotion = seen.find((item) => item.method === 'PUT' && item.path.includes('/motion/'))
  assert.equal(putMotion.path, '/my-bucket/annual-memories/motion/' + clip.file)
  assert.equal(putMotion.contentType, 'video/mp4')
  const putManifest = seen.find((item) => item.method === 'PUT' && item.path.endsWith('/manifest.json'))
  assert.equal(putManifest.contentType, 'application/json')
  assert.deepEqual(problems, [])
  console.log('S3 兼容存储的路径风格请求、图片/音频/动态视频读写、发布、版本冲突与下线清理通过')
} finally {
  fake.close()
}
