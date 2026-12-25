export interface MusicState {
  hasTrack: boolean
  playing: boolean
  pending: boolean
}

// 展厅背景音乐：循环播放；浏览器拦截自动播放时，在用户第一次点击或按键后自动开始。
export class Music {
  private readonly audio = new Audio()
  private pending = false
  private unlockedAt = 0
  private currentName = ''

  constructor(private onChange: (state: MusicState) => void) {
    this.audio.loop = true
    this.audio.preload = 'auto'
    this.audio.volume = 0.7
    const sync = () => this.emit()
    this.audio.addEventListener('play', sync)
    this.audio.addEventListener('pause', sync)
    this.audio.addEventListener('ended', sync)
    this.audio.addEventListener('error', sync)
    const unlock = () => {
      if (!this.pending) return
      this.unlockedAt = performance.now()
      void this.play()
    }
    window.addEventListener('pointerdown', unlock, { capture: true })
    window.addEventListener('keydown', unlock, { capture: true })
    window.addEventListener('touchstart', unlock, { capture: true, passive: true })
  }

  get name() {
    return this.currentName
  }
  get playing() {
    return !!this.audio.src && !this.audio.paused && !this.audio.ended
  }
  state(): MusicState {
    return { hasTrack: !!this.audio.src, playing: this.playing, pending: this.pending }
  }
  private emit() {
    this.onChange(this.state())
  }

  async play() {
    if (!this.audio.src) return
    try {
      await this.audio.play()
      this.pending = false
    } catch {
      this.pending = true
    }
    this.emit()
  }
  pause() {
    this.pending = false
    this.audio.pause()
    this.emit()
  }
  toggle() {
    // 这次操作刚刚触发了「解锁自动播放」，不作为暂停操作。
    if (performance.now() - this.unlockedAt < 400) return
    if (this.playing) this.pause()
    else void this.play()
  }
  load(src: string, name: string, autoplay = true) {
    this.audio.pause()
    this.currentName = name
    this.audio.src = src
    this.audio.load()
    this.pending = false
    this.emit()
    if (autoplay) void this.play()
  }
  unload() {
    this.pending = false
    this.audio.pause()
    this.audio.removeAttribute('src')
    this.audio.load()
    this.currentName = ''
    this.emit()
  }
}
