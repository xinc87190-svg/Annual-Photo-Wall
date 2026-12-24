import './arrange.css'
import type { Editor } from '../interaction/edit'
import type { PhotoWall } from '../scene/photoWall'
import type { Album } from '../storage/db'
import { el, notice } from './overlay'

export function bindArrange(
  walls: PhotoWall[],
  editor: Editor,
  album: Album,
  activeMonth: () => number,
  invalidate: () => void,
): () => void {
  const add = el<HTMLButtonElement>('add')
  add.insertAdjacentHTML(
    'afterend',
    `<div class="arrangeGroup">
      <button id="arrange" title="按相框比例居中排版，填补空位并摆正照片">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 3h7v10H3zM14 3h7v5h-7zM3 17h7v4H3zM14 12h7v9h-7z"/>
        </svg>一键排版
      </button>
      <label class="scopeChoice">
        <select id="arrangeScope" aria-label="排版范围" title="选择排版范围">
          <option value="current">本月</option><option value="all">全馆</option>
        </select>
      </label>
    </div>
    <button id="undoArrange" hidden title="撤销上次排版" aria-label="撤销排版">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="m9 4-6 6 6 6M3 10h11a7 7 0 0 1 7 7v2"/>
      </svg><span>撤销</span>
    </button>`,
  )
  const arrange = el<HTMLButtonElement>('arrange')
  const scope = el<HTMLSelectElement>('arrangeScope')
  const undo = el<HTMLButtonElement>('undoArrange')
  let saving = false
  let month = -1
  function refresh() {
    const next = editor.selected?.data.month ?? activeMonth()
    if (month !== next) {
      month = next
      scope.options[0].textContent = month ? month + ' 月' : '本月'
      scope.options[0].disabled = !month
      scope.value = month ? 'current' : 'all'
    }
    arrange.disabled = undo.disabled = add.disabled || saving
  }
  const watch = new MutationObserver(refresh)
  watch.observe(el('months'), { subtree: true, attributeFilter: ['aria-current'] })
  watch.observe(el('editor'), { attributeFilter: ['hidden'] })
  watch.observe(add, { attributeFilter: ['disabled'] })
  refresh()

  function clearUndo() {
    undo.hidden = true
    undo.onclick = null
  }
  async function persist(entries: Parameters<Album['saveLayout']>[0], message: string) {
    saving = true
    refresh()
    const saved = await album.saveLayout(entries)
    saving = false
    refresh()
    if (saved) notice(message)
  }
  arrange.onclick = () => {
    if (!editor.enabled || add.disabled) return
    const target = scope.value === 'all' ? 0 : month
    const affected = walls.filter((w) => !target || w.panel.month === target)
    const frames = affected.flatMap((w) => w.frames)
    if (!frames.length) return notice('所选范围还没有照片')
    const before = frames.map((f) => ({
      frame: f,
      pose: { ...f.pose },
      placement: f.data.placement,
      anchor: f.data.anchor,
    }))
    editor.select()
    affected.forEach((wall) => wall.arrange())
    const label = target ? target + ' 月' : '全馆'
    invalidate()
    // 连点两次时仍可撤销到第一次排版前的位置。
    const unchanged = before.every(({ frame, pose, placement }) => {
      const p = frame.pose
      return (
        placement &&
        pose.x === p.x &&
        pose.y === p.y &&
        pose.width === p.width &&
        pose.rotation === p.rotation
      )
    })
    if (unchanged) return notice(label + '已排好，无需调整')
    const entries = frames.map((f) => f.data)
    void persist(entries, label + '已排版，共 ' + frames.length + ' 张照片')
    undo.hidden = false
    undo.title = '撤销' + label + '排版'
    undo.onclick = () => {
      if (!editor.enabled || add.disabled) return
      editor.select()
      // 只恢复坐标和布局模式，保留排版之后写下的标题与故事。
      for (const { frame, pose, placement, anchor } of before) {
        frame.data.placement = placement
        frame.data.anchor = anchor
        frame.place(pose)
      }
      clearUndo()
      invalidate()
      void persist(entries, '已撤销' + label + '排版')
    }
  }
  return clearUndo
}
