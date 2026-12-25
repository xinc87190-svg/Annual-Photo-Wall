import { el, notice } from '../ui/overlay'
import type { Album } from '../storage/db'
import { Music, type MusicState } from './music'

const MAX_AUDIO = 30 * 1024 * 1024
const TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  webm: 'audio/webm',
}

function audioType(file: File) {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  return TYPES[ext] ?? (file.type.startsWith('audio/') ? file.type : 'audio/mpeg')
}
function probeAudio(src: string) {
  return new Promise<void>((resolve, reject) => {
    const probe = new Audio()
    const timer = window.setTimeout(() => finish(false), 10000)
    const finish = (ok: boolean) => {
      window.clearTimeout(timer)
      probe.onloadedmetadata = null
      probe.onerror = null
      probe.removeAttribute('src')
      probe.load()
      if (ok) resolve()
      else reject(Error('无法解码音频'))
    }
    probe.preload = 'metadata'
    probe.onloadedmetadata = () => finish(true)
    probe.onerror = () => finish(false)
    probe.src = src
  })
}

// 留声机：管理背景音乐的播放状态与「添加/更换/移除音乐」面板；访客只能切换播放或暂停。
export class Gramophone {
  readonly music: Music
  private ownUrl?: string

  constructor(
    private album: Album,
    private owner: boolean,
  ) {
    this.music = new Music((state) => this.paint(state))
    el('music').onclick = () => this.music.toggle()
    if (!owner) {
      this.paint(this.music.state())
      return
    }
    const dialog = el<HTMLDialogElement>('audioDialog')
    const input = el<HTMLInputElement>('audioFile')
    el('audioClose').onclick = () => dialog.close()
    el('audioPlay').onclick = () => this.music.toggle()
    el('audioPick').onclick = () => input.click()
    el('audioRemove').onclick = () => void this.remove()
    input.onchange = () => void this.pick()
    dialog.addEventListener('close', () => {
      input.value = ''
    })
    this.paint(this.music.state())
  }

  private paint(state: MusicState) {
    const button = el('music')
    button.hidden = !state.hasTrack
    button.classList.toggle('playing', state.playing)
    button.classList.toggle('awaiting', state.pending && state.hasTrack)
    const label = state.playing
      ? '暂停音乐'
      : state.pending && state.hasTrack
        ? '点击任意处播放音乐'
        : '播放音乐'
    button.title = label
    button.setAttribute('aria-label', label)
    const stateEl = document.getElementById('audioState')
    if (!stateEl) return
    stateEl.textContent = state.hasTrack
      ? (state.playing ? '正在播放：' : '已添加音乐：') + this.music.name
      : '还没有添加音乐，这里静悄悄的。'
    const play = el<HTMLButtonElement>('audioPlay')
    play.hidden = !state.hasTrack
    play.textContent = state.playing ? '暂停' : '播放'
    el<HTMLButtonElement>('audioPick').textContent = state.hasTrack ? '更换音乐' : '添加音乐'
    el<HTMLButtonElement>('audioRemove').hidden = !state.hasTrack
  }

  private useUrl(src: string, name: string, autoplay = true) {
    this.music.load(src, name, autoplay)
  }

  private async pick() {
    const input = el<HTMLInputElement>('audioFile')
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    if (file.size > MAX_AUDIO) {
      notice('音频文件不能超过 30 MB')
      return
    }
    const probeUrl = URL.createObjectURL(file)
    try {
      await probeAudio(probeUrl)
    } catch {
      URL.revokeObjectURL(probeUrl)
      notice('无法播放这个音频，请换一个 MP3、WAV、M4A 等常见格式')
      return
    }
    URL.revokeObjectURL(probeUrl)
    const name = (file.name.replace(/\.[^.]+$/, '').trim() || '背景音乐').slice(0, 80)
    const type = audioType(file)
    await this.album.saveAudio(file, name, type)
    if (this.ownUrl) URL.revokeObjectURL(this.ownUrl)
    this.ownUrl = URL.createObjectURL(file)
    this.useUrl(this.ownUrl, name)
    notice('已添加音乐：' + name + '，之后每次进入都会自动播放')
  }

  private async remove() {
    await this.album.removeAudio()
    if (this.ownUrl) {
      URL.revokeObjectURL(this.ownUrl)
      this.ownUrl = undefined
    }
    this.music.unload()
    notice('已移除音乐')
  }

  openDialog() {
    const dialog = el<HTMLDialogElement>('audioDialog')
    this.paint(this.music.state())
    if (!dialog.open) dialog.showModal()
  }

  // 供外部（如导入备份后）替换当前音源。
  loadExternal(src: string, name: string, autoplay = true) {
    this.useUrl(src, name, autoplay)
  }
  unload() {
    this.music.unload()
  }
  toggle() {
    this.music.toggle()
  }
}
