import { Vector3 } from 'three'
import { readBatch } from '../data/import'
import { decode, type Entry } from '../data/photos'
import type { PhotoFrame } from '../scene/photoFrame'
import type { PhotoWall } from '../scene/photoWall'
import type { Album } from '../storage/db'
import { el, notice } from '../ui/overlay'
import type { Picker } from './pick'
import type { Editor } from './edit'
import { bindDrop, type Target } from './drop'

interface Options {
  clearUndo: () => void
  walls: PhotoWall[]
  album: Album
  editor: Editor
  pick: Picker
  edge: number
  mount: (data: Entry, picture: HTMLCanvasElement) => PhotoFrame
  invalidate: () => void
  activeMonth: () => number
  visit: (month: number) => void
  stop: () => void
  refreshMusic?: () => void
}

export function bindImport({
  clearUndo,
  walls,
  album,
  editor,
  pick,
  edge,
  mount,
  invalidate,
  activeMonth,
  visit,
  stop,
  refreshMusic,
}: Options) {
  const all = () => walls.flatMap((w) => w.frames)
  const bulk = el<HTMLInputElement>('bulkFiles')
  const button = el<HTMLButtonElement>('quickImport')
  const files = el<HTMLInputElement>('files')
  const samples = el('samples')
  const stash: PhotoFrame[] = []
  const setting = 'annual-memories.hide-examples'
  let busy = false
  const refreshToggle = () => {
    samples.hidden =
      !stash.length && (!all().some((f) => f.data.demo) || !all().some((f) => !f.data.demo))
    samples.querySelector('span')!.textContent = stash.length ? '显示示例' : '隐藏示例'
  }
  function toggleExamples() {
    clearUndo()
    const hide = !stash.length
    editor.select()
    if (hide) {
      for (const wall of walls) {
        const locked = wall.frames.filter((f) => f.data.demo)
        for (const f of locked) {
          pick.remove(f)
          wall.frames.splice(wall.frames.indexOf(f), 1)
          f.group.visible = false
          stash.push(f)
        }
      }
    } else {
      for (const f of stash.splice(0).reverse()) {
        f.group.visible = true
        pick.register(f)
        walls[f.data.month - 1].frames.unshift(f)
      }
    }
    try {
      localStorage.setItem(setting, String(hide))
    } catch {
      /* 当前会话仍可切换 */
    }
    walls.forEach((w) => w.layout())
    invalidate()
    refreshToggle()
  }
  samples.onclick = toggleExamples
  try {
    if (localStorage.getItem(setting) === 'true' && all().some((f) => f.data.demo)) toggleExamples()
  } catch {
    /* 浏览器禁用存储 */
  }
  refreshToggle()

  async function add(list: File[], target?: Target, manual = false) {
    if (busy || !list.length) return
    busy = true
    clearUndo()
    stop()
    editor.select()
    button.disabled = true
    el<HTMLButtonElement>('add').disabled = true
    el<HTMLButtonElement>('tunnel').disabled = true
    let added = 0,
      updated = 0,
      invalid = 0,
      unsaved = false
    const changed = new Set<number>()
    let last: PhotoFrame | undefined
    try {
      const known = new Map([...all(), ...stash].map((f) => [f.data.id, f]))
      const batch = await readBatch(
        list,
        new Map([...known].map(([id, f]) => [id, f.data])),
        target?.panel.month,
      )
      invalid = batch.failed
      if (batch.audio) {
        await album.saveAudio(batch.audio.blob, batch.audio.name, batch.audio.type)
        refreshMusic?.()
      }
      for (const [index, { data, file, motion }] of batch.items.entries()) {
        try {
          if (batch.items.length > 4 && index % 6 === 0)
            notice('正在导入 ' + (index + 1) + ' / ' + batch.items.length)
          const old = known.get(data.id)
          if (old) {
            if (old.data.deleted) continue
            old.restyle(data.style ?? 'white')
            old.reshape(data.shape ?? 'natural', data.ratio)
            Object.assign(old.data, data)
            if (data.placement) old.place(data.placement)
            if (!(await album.save(old.data, undefined, [], motion))) unsaved = true
            updated++
          } else if (file) {
            const image = await decode(file, edge)
            if (target && manual && added === 0) {
              data.placement = { x: target.point.x, y: target.point.y, width: 0.52, rotation: 0 }
            }
            const f = mount(data, image)
            if (data.placement) {
              f.place(data.placement)
              data.placement = { ...f.pose }
            }
            last = f
            known.set(data.id, f)
            if (!(await album.save(data, file, [], motion))) unsaved = true
            added++
          } else {
            invalid++
            continue
          }
          changed.add(data.month)
        } catch {
          invalid++
        }
      }
      for (const m of changed) walls[m - 1].layout()
      if (!target && last)
        visit(
          Math.min(
            ...batch.items.filter((i) => i.file && known.has(i.data.id)).map((i) => i.data.month),
          ),
        )
      if (editor.enabled && last && target) editor.select(last)
      invalidate()
      refreshToggle()
      const status = []
      const moving = batch.items.filter((item) => item.motion).length
      if (added) status.push('已导入 ' + added + ' 张照片' + (moving ? '（含 ' + moving + ' 张动态照片）' : ''))
      if (updated) status.push('恢复 ' + updated + ' 项配置')
      if (invalid) {
        const details = batch.problems
          .slice(0, 2)
          .map((text) => (text.length > 60 ? text.slice(0, 59) + '…' : text))
        status.push(
          invalid +
            ' 项无法读取或缺少原图' +
            (details.length ? '（' + details.join('；') + (batch.problems.length > 2 ? ' 等' : '') + '）' : ''),
        )
      }
      if (unsaved) status.push('本机存储不足，请及时打包备份')
      notice(status.join('，') || '没有可导入的照片，请同时选择配置和原图')
    } catch {
      notice('导入失败，请检查照片或备份文件')
    } finally {
      busy = false
      button.disabled = false
      el<HTMLButtonElement>('add').disabled = false
      el<HTMLButtonElement>('tunnel').disabled = false
      invalidate()
    }
  }
  button.onclick = () => bulk.click()
  bulk.onchange = () => {
    void add(Array.from(bulk.files ?? []))
    bulk.value = ''
  }
  el('add').onclick = () => files.click()
  files.onchange = () => {
    if (!files.files?.length) return
    const list = Array.from(files.files)
    files.value = ''
    const center = pick.board(innerWidth / 2, innerHeight / 2)
    const month = center?.panel.month || activeMonth() || 1
    void add(list, center ?? { panel: walls[month - 1].panel, point: new Vector3() }).then(() => {
      if (!center) visit(month)
    })
  }
  const hasPreview = bindDrop(
    pick,
    () =>
      editor.enabled &&
      !busy &&
      !el<HTMLDialogElement>('guide').open &&
      !document.querySelector('#shareDialog[open], #audioDialog[open]') &&
      !el<HTMLDialogElement>('viewer').open,
    stop,
    (files, target) => {
      void add(files, target, true)
    },
    notice,
  )
  return { hasPreview, refreshToggle }
}
