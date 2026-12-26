import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const data = readFileSync('public/models/room.glb')
assert.equal(data.toString('ascii', 0, 4), 'glTF')
assert.equal(data.readUInt32LE(4), 2)
assert.equal(data.readUInt32LE(8), data.length)
assert.ok(data.length < 15_000_000)
const end = 20 + data.readUInt32LE(12)
const gltf = JSON.parse(data.toString('utf8', 20, end))
const bin = data.subarray(end + 8)
const byName = new Map(gltf.nodes.map((n) => [n.name, n]))
const count = (prefix) => gltf.nodes.filter((n) => n.name.startsWith(prefix)).length
const close = (a, b) => Math.abs(a - b) < 1e-5
assert.ok(!gltf.cameras && !gltf.extensions?.KHR_lights_punctual)
assert.equal(count('panel_'), 12)
assert.equal(count('title_'), 12)
assert.equal(count('photo_'), 0)
assert.equal(count('collider_'), 24)
assert.ok(count('gramophone_') >= 5, '缺少留声机模型节点')
for (const key of ['gramophone_base', 'gramophone_metal', 'gramophone_horn', 'gramophone_record', 'gramophone_label',
                   'gramophone_seams', 'gramophone_bell', 'gramophone_lip', 'gramophone_enamel'])
  assert.ok(byName.has(key), '缺少留声机部件 ' + key)
const axis = byName.get('gramophone_record').translation
const mark = byName.get('gramophone_label').translation
assert.ok(close(axis[0], mark[0]) && close(axis[2], mark[2]), '唱片与唱标应同轴旋转')
assert.ok(byName.has('console') && byName.has('collider_console'), '缺少边桌或碰撞体')
assert.ok(
  byName.has('collider_end_entry_left') && byName.has('collider_end_entry_right'),
  '入口门洞两侧碰撞体缺失',
)
assert.ok(byName.has('collider_end_back'), '后厅后墙碰撞体缺失')
assert.ok(!byName.has('collider_end_entry'), '旧入口整面碰撞体应已移除')
for (const key of ['cabinet', 'pouf', 'vase', 'clock', 'clock_face', 'poster_1', 'poster_2', 'crate', 'gramophone_felt'])
  assert.ok(byName.has(key), '缺少音乐角装饰陈设 ' + key)
assert.ok(count('foliage_') >= 2 && count('sleeve_') >= 3, '缺少干枝叶片或黑胶唱片')
for (const prefix of ['collider_pot', 'planter', 'pot_trim', 'soil', 'stems', 'leaf_'])
  assert.equal(count(prefix), 0, '窗边仍有盆栽网格或碰撞体 ' + prefix)
assert.ok(count('lamp_') >= 12)
const spawn = byName.get('spawn')
assert.ok(spawn && close(spawn.translation[1], 1.6))
const baked = Boolean(spawn.extras?.lightmap)
let previous
for (let month = 1; month <= 12; month++) {
  const id = String(month).padStart(2, '0')
  const panel = byName.get('panel_' + id),
    title = byName.get('title_' + id)
  assert.equal(panel.extras.month, month)
  assert.ok(title)
  assert.ok(!panel.scale && !panel.rotation)
  const [x, y, z] = panel.translation
  assert.ok(month < 7 ? z < 0 : z > 0)
  assert.ok(x === title.translation[0] && title.translation[1] > y)
  if (month !== 1 && month !== 7) assert.ok(month < 7 ? x > previous : x < previous)
  const opposite = byName.get('panel_' + String(13 - month).padStart(2, '0'))
  assert.ok(close(x, opposite.translation[0]) && close(z, -opposite.translation[2]))
  previous = x
  const vertices = gltf.accessors[gltf.meshes[panel.mesh].primitives[0].attributes.POSITION]
  assert.ok(vertices.max.every((v, k) => close(v, -vertices.min[k])))
  if (month === 1)
    console.log(
      '展板宽、高、厚（米）',
      vertices.max.map((v) => +(v * 2).toFixed(4)),
    )
}
let tris = 0,
  uv1 = 0
for (const node of gltf.nodes) {
  if (node.mesh === undefined) continue
  for (const primitive of gltf.meshes[node.mesh].primitives) {
    tris += gltf.accessors[primitive.indices].count / 3
    if (baked && !/^(collider_|window_view$)/.test(node.name)) {
      assert.ok('TEXCOORD_1' in primitive.attributes, node.name)
      uv1++
    }
  }
}
assert.ok(tris > 0 && tris < 150000)
function png(bytes) {
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
  const dims = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
  assert.ok(dims.every((v) => v > 0 && v <= 2048))
  return dims
}
const images = {}
for (const img of gltf.images) {
  const v = gltf.bufferViews[img.bufferView]
  images[img.name] = png(bin.subarray(v.byteOffset, v.byteOffset + v.byteLength))
}
if (baked) images.lightmap = png(readFileSync('public/models/lightmap.png'))
console.log({
  generator: gltf.asset.generator,
  bytes: data.length,
  triangles: tris,
  panels: count('panel_'),
  titles: count('title_'),
  lamps: count('lamp_'),
  colliders: count('collider_'),
  baked,
  uv1,
  images,
})
