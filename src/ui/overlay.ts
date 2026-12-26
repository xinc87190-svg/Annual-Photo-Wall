import { MONTHS, two, type Style } from '../data/photos'
import { viewerMarkup } from './viewer'
import type { PhotoFrame } from '../scene/photoFrame'

export function el<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}
const paths = {
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6"/>',
  stars:
    '<path d="M10 3c.9 6 1.8 7 7 8-5.2 1-6.1 2-7 8-.9-6-2-7-7-8 5-1 6.1-2 7-8zM19 2v5m-2.5-2.5h5m-2 11v5m-2.5-2.5h5"/>',
  link: '<path d="m10 14 4-4m-7 3-2 2a4 4 0 0 0 6 6l4-4a4 4 0 0 0 0-6m2 0 2-2a4 4 0 0 0-6-6L9 7a4 4 0 0 0 0 6"/>',
  share:
    '<circle cx="6" cy="12" r="2.3"/><circle cx="17.5" cy="5.5" r="2.3"/><circle cx="17.5" cy="18.5" r="2.3"/><path d="m8.1 10.9 7.2-4.3M8.1 13.1l7.2 4.3"/>',
  grip: '<path d="m5 19 14-14M9 5h10v10M5 9v10h10"/>',
  back: '<path d="M21 12H3m8-8-8 8 8 8"/>',
  advance: '<path d="M5 12l7-7 7 7m-14 6 7-7 7 7"/>',
  hide: '<path d="M2 12Q12-3 22 12 12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  play: '<path d="M7 4.8q0-1.5 1.4-.7l11.5 7q1.3.9 0 1.8l-11.5 7q-1.4.8-1.4-.7z"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  pen: '<path d="m14 5 5 5M4 20l5.2-1.2L21 7q1-1 0-2l-2-2q-1-1-2 0L5.2 14.8z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9a2.8 2.8 0 1 1 4.3 2.4c-1.1.7-1.6 1.1-1.6 2.5m0 3h.01" stroke-width="2"/>',
  mouse: '<rect x="5.5" y="2" width="13" height="20" rx="6.5"/><path d="M12 6v4"/>',
  expand: '<path d="M3 9V4q0-1 1-1h5m6 0h5q1 0 1 1v5M3 15v5q0 1 1 1h5m6 0h5q1 0 1-1v-5"/>',
  picture:
    '<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="m3 17 5-5 4 4 4-5 5 5"/><circle cx="9" cy="9" r="1"/>',
  lens: '<circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6M7 10h6m-3-3v6"/>',
  home: '<path d="M2.5 11 12 3l9.5 8M5 9v11h5v-6h4v6h5V9"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  down: '<path d="M12 2v13m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  zip: '<path d="M4 8h16v12H4zM3 4h18v4H3zm7 8h4"/>',
  close: '<path d="M5 5l14 14M5 19 19 5"/>',
  prev: '<path d="m15 5-7 7 7 7"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  rotate: '<path d="M20 10a8 8 0 1 1-2.3-4.1L20 8M20 3v6h-6"/>',
  trash: '<path d="M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v5m10-5v5M3 11h18"/>',
  move: '<path d="M12 3v18M3 12h18M8.5 6.5 12 3l3.5 3.5M8.5 17.5 12 21l3.5-3.5M6.5 8.5 3 12l3.5 3.5M17.5 8.5 21 12l-3.5 3.5"/>',
  note: '<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.6" cy="17.5" r="2.5"/><circle cx="16.6" cy="15.5" r="2.5"/>',
}
function icon(id: keyof typeof paths) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    paths[id] +
    '</svg>'
  )
}
const logo =
  '<svg viewBox="0 0 44 44" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="4" y="7" width="32" height="32" rx="4" transform="rotate(-11 20 23)" opacity=".75"/><rect x="10" y="7" width="31" height="32" rx="4" fill="#fcf2dc" stroke="#fcf2dc"/><path d="M13.5 30V11h24v19z" stroke="none" fill="#a75330"/><circle cx="30.5" cy="17" r="3.2" stroke="none" fill="#ffd390"/><path d="M13.5 27l7-7 8 6 5-3 4 3v4h-24z" stroke="none" fill="#fcf2dc"/></svg>'
export const viewer = () => el<HTMLDialogElement>('viewer')
export function interfaceHTML() {
  const year = new Date().getFullYear()
  el('hud').innerHTML = `
    <button id="brand" title="回到展厅入口" aria-label="${year}年度回忆，回到展厅入口">${logo}<b>${year}年度回忆</b></button>
    <header>
      <button class="glass" id="quickImport" title="多选照片、动态照片或短视频按月导入，也可选择照片 ZIP 或 JSON 配置">${icon('upload')}一键导入</button>
      <button id="share" class="glass" hidden title="分享展厅：生成离线 HTML 文件，发给朋友双击就能参观" aria-label="分享展厅">${icon('share')}<span>分享</span></button>
      <div class="glass actions">
        <button id="tunnel">${icon('stars')}时空隧道</button><i></i>
        <button id="tour" aria-pressed="false"></button><i></i>
        <button id="edit" aria-pressed="false">${icon('pen')}编辑模式<span class="switch"></span></button>
      </div>
      <button id="return" class="dark" hidden>${icon('back')}返回展厅</button>
      <button id="help" class="glass round" aria-label="操作指南" title="操作指南">${icon('help')}</button>
    </header>
    <nav class="glass" aria-label="跳到月份" id="months">
      <button id="calendar" aria-label="月份索引" title="月份索引">${icon('calendar')}</button>
      ${MONTHS.map((m) => '<button data-month="' + m + '" title="' + m + '月" aria-label="' + m + '月">' + two(m) + '</button>').join('')}
    </nav>
    <div id="hints" class="dark dock">
      <span class="desktop"><b class="keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></b>移动</span>
      <i class="desktop"></i><span>${icon('mouse')}拖动环顾</span><i></i><span>${icon('lens')}点击看图</span>
    </div>
    <div id="tourbar" hidden class="dark dock"><span id="tourlabel"></span><i></i>任意操作退出</div>
    <input type="file" multiple hidden id="bulkFiles" accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif,image/heic,image/heif,video/mp4,video/quicktime,video/webm,video/x-matroska,video/3gpp,.mp4,.mov,.m4v,.webm,.mkv,.3gp,.zip,.json">
    <button id="samples" class="dark" hidden>${icon('hide')}<span>隐藏示例</span></button>
    <div id="journey" class="dark dock" hidden>
      <strong id="journeyMonth"></strong><i></i>
      <button id="rewind" title="按住后退 · S" aria-label="按住后退">${icon('advance')}</button>
      <button id="cruise" aria-pressed="false">${icon('play')}自动前进</button>
      <button id="forward" title="按住前进 · W" aria-label="按住前进">${icon('advance')}</button>
      <i class="desktop"></i><span class="desktop">W / S 前后移动</span>
    </div>
    <div id="yearline" hidden><div></div></div>
    <div id="toolbox" class="glass dock" hidden>
      <button id="add">${icon('plus')}添加照片</button>
      <button id="export">${icon('down')}导出配置</button>
      <button id="zip" title="打包添加的原图和配置">${icon('zip')}打包照片</button>
      <button id="publishSite" title="发布到自己的网站，或生成访客链接和二维码">${icon('link')}<span class="btnLabel">发布<span class="wideOnly">到网站</span></span></button>
    </div>
    <section id="editor" class="glass" aria-label="相框设置" hidden>
      <div class="editorTitle"><b>相框设置</b><button id="unselect" title="完成" aria-label="完成编辑">${icon('close')}</button></div>
      <input id="caption" aria-label="照片标题" maxlength="140" placeholder="写下照片标题">
      <div class="frameRow">
        <label>形状<select id="shape" aria-label="相框形状">
          <option value="natural">原比例</option><option value="square">正方形</option>
          <option value="portrait">竖幅</option><option value="landscape">横幅</option>
          <option value="round">圆形</option><option value="arch">拱形</option>
          <option value="heart">心形</option><option value="custom">自定义</option>
        </select></label>
        <label>材质<select id="frameStyle" aria-label="画框样式"><option value="wood">木框</option><option value="white">白框</option><option value="instant">拍立得</option></select></label>
      </div>
      <div class="sizeGroup">
        <div class="sizeIntro">尺寸 <span>厘米</span></div>
        <div class="frameRow dims">
          <label>宽<input type="number" step="0.1" min="20" max="160" aria-label="相框宽度（厘米）" id="widthCm"></label>
          <button id="lock" title="锁定宽高比，点击解锁" aria-label="锁定宽高比" aria-pressed="true">${icon('link')}</button>
          <label>高<input type="number" step="0.1" min="5" max="194" aria-label="相框高度（厘米）" id="heightCm"></label>
        </div>
        <input id="size" type="range" min="20" max="160" step=".1" aria-label="相框大小">
      </div>
      <div class="editorBottom">
        <button id="inspect">${icon('pen')}写故事</button>
        <button id="rotate" title="旋转 15° (R)" aria-label="旋转">${icon('rotate')}</button>
        <button id="delete" title="删除 (Delete)" aria-label="删除">${icon('trash')}</button>
      </div>
    </section>
    <button id="handle" hidden title="拖动调整大小" aria-label="拖动调整大小">${icon('grip')}</button>
    <input id="files" type="file" hidden multiple accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif,image/heic,image/heif,video/mp4,video/quicktime,video/webm,video/x-matroska,video/3gpp,.mp4,.mov,.m4v,.webm,.mkv,.3gp">
    <div id="stick" role="group" aria-label="移动摇杆：按住拖动控制行走">
      <div id="stickKnob">${icon('move')}</div>
    </div>
    <div class="corner">
      <button id="music" class="dark round" title="播放/暂停音乐" aria-label="播放/暂停音乐" hidden>${icon('note')}</button>
      <button id="home" class="dark round" title="回到入口" aria-label="回到入口">${icon('home')}</button>
      <button id="fullscreen" class="dark round" title="切换全屏" aria-label="切换全屏">${icon('expand')}</button>
    </div>
    <div id="note" class="dark" hidden role="status"></div>
    ${viewerMarkup}
    <dialog id="guide">
      <button class="round" id="dismiss" aria-label="关闭">${icon('close')}</button>
      <h2>参观指南</h2>
      <dl><dt>漫步</dt><dd>按住鼠标或单指拖动环顾，用 WASD 或方向键移动，手机上左手推摇杆行走，右手同时滑动画面转向，松开摇杆停下。点击月份直达展板，点击房屋图标回到入口。</dd>
      <dt>导入</dt><dd>点击「一键导入」多选照片，按文件名前缀、拍摄日期或文件日期归月。动态照片也直接选：安卓内嵌视频的 JPEG、iPhone 实况照片（成对同名的 JPG/HEIC 与 MOV），以及 MP4、MOV、WebM、MKV、3GP 短视频（单个不超过 200 MB）都能变成会动的照片，相框右下角带播放角标。也能导入已打包的 ZIP，或选择 JSON 与配套原图。点击「隐藏示例」只看自己的照片。</dd>
      <dt>看图</dt><dd>点击照片，滚轮、双击或双指缩放，放大后可拖动。动态照片在大图里自动播放一次后停下，左下角「再播一次」可重新播放，也可暂停/继续和开启声音（空格键同样可用）。右侧能直接修改标题、写下故事。← → 翻页，Esc 返回。</dd>
      <dt>布展</dt><dd>开启编辑模式，把图片拖到展板，或点击「添加照片」放到当前月份。选中后可拖动、改形状或拉动角标调大小。解锁宽高比可独立调整宽和高。R 旋转，Delete 删除并保留空位。点「一键排版」按相框比例整理当前月或全馆，下一次调整前可撤销。</dd>
      <dt>隧道</dt><dd>用 W、S 或上下方向键、滚轮穿行，也可以按住底部箭头或打开自动前进。点击浮现的照片读故事。</dd>
      <dt>留声机</dt><dd>入口后方新拓展了音乐角，摆着一台留声机。主人点击它可以添加、更换或移除背景音乐（MP3、WAV、M4A 等）；添加后每次进入展厅都会自动播放，发布到网站或分享离线展厅时也会一起带走。右下角的音符按钮（或访客点击留声机）可随时暂停或播放。</dd>
      <dt>保存</dt><dd>编辑时自动保存到当前浏览器。顶部「分享」直接生成离线 HTML 文件，发给朋友双击就能参观，不需要网址。编辑模式底部的「发布到网站」用于更新访客网址、生成链接和二维码。换设备前可打包照片备份。</dd></dl>
    </dialog>
    <dialog id="audioDialog" aria-labelledby="audioTitle">
      <button class="round" id="audioClose" aria-label="关闭">${icon('close')}</button>
      <h2 id="audioTitle">留声机</h2>
      <p id="audioState">还没有添加音乐，这里静悄悄的。</p>
      <p id="audioTip">选择一段音频（MP3、WAV、M4A、OGG、FLAC 等）。添加后每次进入展厅都会自动播放，发布到网站或分享离线展厅时也会一起带走。</p>
      <div id="audioActions">
        <button id="audioPlay" class="glass" hidden>播放</button>
        <button id="audioPick">添加音乐</button>
        <button id="audioRemove" class="glass" hidden>移除音乐</button>
      </div>
      <input id="audioFile" type="file" hidden accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.webm">
    </dialog>
  `
  setTour(false)
}
export function setTour(active: boolean, month?: number) {
  document.body.classList.toggle('touring', active)
  el('tour').innerHTML = active ? icon('pause') + '结束巡游' : icon('play') + '自动巡游'
  el('tour').setAttribute('aria-pressed', String(active))
  el('tourbar').hidden = !active
  el('hints').hidden = active || !el('toolbox').hidden
  if (month) el('tourlabel').textContent = '正在参观 ' + month + ' 月'
}
export function showEditor(frame?: PhotoFrame) {
  el('editor').hidden = !frame
  if (frame) {
    el<HTMLInputElement>('caption').value = frame.data.caption
    el<HTMLSelectElement>('frameStyle').value = frame.style
    el<HTMLSelectElement>('shape').value = frame.shape
    syncDimensions(frame)
  }
}
export function styleChoice() {
  return el<HTMLSelectElement>('frameStyle').value as Style
}
export function monthIndex(month: number) {
  document.querySelectorAll<HTMLElement>('[data-month]').forEach((btn) => {
    btn.setAttribute('aria-current', String(Number(btn.dataset.month) === month))
  })
}
let toastTimer = 0
export function notice(message: string) {
  el('note').hidden = false
  el('note').textContent = message
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (el('note').hidden = true), 3400)
}
export function syncDimensions(frame: PhotoFrame) {
  const width = frame.pose.width
  el<HTMLInputElement>('widthCm').value = String(Math.round(width * 1000) / 10)
  el<HTMLInputElement>('heightCm').value = String(Math.round((width / frame.aspect) * 1000) / 10)
  el<HTMLInputElement>('size').value = String(width * 100)
}
export function setCruise(active: boolean) {
  el('cruise').innerHTML = active ? icon('pause') + '暂停前进' : icon('play') + '自动前进'
  el('cruise').setAttribute('aria-pressed', String(active))
}

