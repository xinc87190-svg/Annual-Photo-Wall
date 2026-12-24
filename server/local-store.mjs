import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { dirname, resolve, sep } from 'node:path'

// 以目录为桶的极简对象存储：key 形如 manifest.json、images/<sha256>.jpg。
export function createLocalStore(dir) {
  const root = resolve(dir)
  const pathOf = (key) => {
    const file = resolve(root, key)
    if (!file.startsWith(root + sep)) throw Error('非法存储路径')
    return file
  }
  async function get(key) {
    try {
      return new Uint8Array(await readFile(pathOf(key)))
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }
  async function put(key, bytes) {
    const file = pathOf(key)
    await mkdir(dirname(file), { recursive: true })
    // 先写临时文件再改名，避免中途断电留下半截清单。
    const temp = file + '.' + randomBytes(6).toString('hex') + '.tmp'
    await writeFile(temp, bytes)
    await rename(temp, file)
  }
  async function remove(key) {
    try {
      await unlink(pathOf(key))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return { get, put, delete: remove, deleteMany: (keys) => Promise.all(keys.map(remove)) }
}
