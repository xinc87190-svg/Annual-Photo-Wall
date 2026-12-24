import { strToU8, zipSync } from 'fflate'
import type { Entry } from '../data/photos'
import type { PhotoFrame } from '../scene/photoFrame'

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}
function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
// A blocked IndexedDB connection must not keep the exhibition behind the loading screen.
function bounded<T>(request: Promise<T>, ms = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(Error('存储操作超时')), ms)
    request.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
export class Album {
  private stored = false
  private version?: string
  get hasDraft() {
    return this.stored || this.version !== undefined
  }
  get persistent() {
    return Boolean(this.db)
  }
  useMemory(images: Map<string, Blob>) {
    this.db?.close()
    this.db = undefined
    this.files = images
  }
  private db?: IDBDatabase
  private files = new Map<string, Blob>()
  constructor(private warn: (text: string) => void) {}
  async load(defaults: Entry[]): Promise<Entry[]> {
    try {
      const req = indexedDB.open('annual-memories-v1', 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore('photos', { keyPath: 'id' })
        req.result.createObjectStore('files')
      }
      const opening = read(req)
      try {
        this.db = await bounded(opening)
      } catch {
        // Opening can complete after the timeout when another tab releases the lock.
        void opening.then(
          (db) => db.close(),
          () => {},
        )
        throw Error('未能打开本机草稿')
      }
      const tx = this.db.transaction(['photos', 'files'])
      const records: Promise<Entry[]> = read(tx.objectStore('photos').getAll())
      const marker: Promise<unknown> = read(tx.objectStore('files').get('draft:version'))
      const [changes, version] = await bounded(Promise.all([records, marker]))
      this.version = typeof version === 'string' ? version : undefined
      this.stored = changes.length > 0
      const result = new Map(defaults.map((p) => [p.id, p]))
      for (const p of changes.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
        if (p.deleted) result.delete(p.id)
        else if (p.local || result.has(p.id)) result.set(p.id, p)
      }
      return [...result.values()]
    } catch {
      this.useMemory(new Map())
      this.warn('浏览器存储不可用，本次修改只能保留到关闭页面')
      return defaults
    }
  }
  // 保留修改前的线上版本号，防止其它设备的更新被旧草稿静默覆盖。
  get draftVersion() {
    return this.version
  }
  async markVersion(version: string) {
    if (!this.db) return
    const tx = this.db.transaction('files', 'readwrite')
    tx.objectStore('files').put(version, 'draft:version')
    await bounded(done(tx))
    this.version = version
  }
  async replace(
    defaults: Entry[],
    photos: Entry[],
    images: Map<string, Blob>,
    version: string,
    initialize = false,
  ) {
    if (!this.db) throw Error('浏览器存储不可用')
    const tx = this.db.transaction(['photos', 'files'], 'readwrite')
    const store = tx.objectStore('photos')
    const files = tx.objectStore('files')
    // A fresh browser may populate a draft. Only an explicitly confirmed import can replace one.
    if (initialize) {
      const [count, existing] = await Promise.all([
        read(store.count()),
        read(files.get('draft:version')),
      ])
      if (count || existing !== undefined) throw Error('另一个窗口已经保存了草稿')
    } else {
      store.clear()
      files.clear()
    }
    for (const p of defaults) store.put({ ...p, deleted: true })
    for (const p of photos) {
      store.put(p)
      const blob = images.get(p.id)
      if (blob) files.put(blob, p.id)
    }
    files.put(version, 'draft:version')
    await bounded(done(tx), 12000)
    this.version = version
    this.stored = true
    this.files.clear()
  }
  async file(id: string): Promise<Blob> {
    const blob =
      this.files.get(id) ??
      (this.db && (await bounded(read(this.db.transaction('files').objectStore('files').get(id)))))
    if (!(blob instanceof Blob)) throw Error('照片已丢失')
    return blob
  }
  async save(p: Entry, blob?: Blob, neighbors: Entry[] = []) {
    if (blob) this.files.set(p.id, blob)
    if (p.deleted) this.files.delete(p.id)
    try {
      if (!this.db) throw Error()
      const tx = this.db.transaction(['photos', 'files'], 'readwrite')
      const photos = tx.objectStore('photos'),
        files = tx.objectStore('files')
      // 删除记录和锁定同墙的其余坐标在同一事务内完成。
      for (const neighbor of neighbors) photos.put(neighbor)
      if (p.deleted && p.local) {
        photos.delete(p.id)
        files.delete(p.id)
      } else {
        photos.put(p)
        if (blob) files.put(blob, p.id)
      }
      await done(tx)
      if (blob) this.files.delete(p.id)
      return true
    } catch {
      this.warn('未能保存到浏览器，请导出备份并检查可用空间')
      return false
    }
  }
  // 排版和撤销都只改照片记录，所有受影响的月份一次提交。
  async saveLayout(entries: Entry[]) {
    try {
      if (!this.db) throw Error()
      const tx = this.db.transaction('photos', 'readwrite')
      const photos = tx.objectStore('photos')
      for (const entry of entries) photos.put(entry)
      tx.commit?.()
      await done(tx)
      return true
    } catch {
      this.warn('排版暂时只在当前页面生效，请打包照片备份')
      return false
    }
  }
  async download(frames: PhotoFrame[], zip = false) {
    const records = frames.map(({ data, pose, style }) => ({
      ...data,
      style,
      placement: pose,
      path: data.file ? 'photos/' + data.file : null,
    }))
    const json = strToU8(JSON.stringify({ version: 1, photos: records }, null, 2))
    const content: Record<string, Uint8Array> = { 'gallery.json': json }
    if (zip)
      for (const p of records)
        if (p.local && p.path) {
          content[p.path] = new Uint8Array(await (await this.file(p.id)).arrayBuffer())
        }
    const bytes = zip ? zipSync(content, { level: 0 }) : json
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], { type: zip ? 'application/zip' : 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = zip ? '年度回忆.zip' : '年度回忆.json'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}
