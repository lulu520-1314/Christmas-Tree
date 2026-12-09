/**
 * 轻铃音。全部用 WebAudio 现场合成，不依赖任何音频文件。
 *
 * 每点亮一颗挂饰播放五声音阶里的下一个音，九颗全部点亮时正好是一段上行的旋律；
 * 点亮最后一颗时再补一串琶音作为收尾。
 */

// C 大调五声音阶：C5 D5 E5 G5 A5 C6 D6 E6 G6
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98];
// 钟音的泛音比例与各自的衰减快慢
const PARTIALS = [
  [1, 1, 1.9],
  [2.76, 0.42, 1.1],
  [5.4, 0.18, 0.7],
  [8.93, 0.08, 0.45],
];

export class Chimes {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.context = null;
    this.note = 0;
  }

  /** 必须在用户的点击动作里调用，浏览器才允许出声。 */
  _ensureContext() {
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return null;
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = 0.32;
      this.master.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    return this.context;
  }

  /** 敲响一个钟音。frequency 为基频，velocity 为力度（0 - 1）。 */
  _strike(frequency, velocity, delay = 0) {
    const context = this.context;
    const start = context.currentTime + delay;
    for (const [ratio, level, decay] of PARTIALS) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency * ratio;
      const duration = 1.6 * decay;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(level * velocity, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(this.master);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.05);
    }
  }

  /** 按已点亮的数量取下一个音。 */
  playStep(step) {
    if (!this.enabled || !this._ensureContext()) return;
    const index = Math.min(step, SCALE.length - 1);
    this._strike(SCALE[index], 0.85);
  }

  /** 原版挂饰被点击时的一声轻响。 */
  playTap() {
    if (!this.enabled || !this._ensureContext()) return;
    this._strike(SCALE[2], 0.5);
  }

  /** 收尾琶音。 */
  playFinale() {
    if (!this.enabled || !this._ensureContext()) return;
    [0, 2, 3, 5, 7].forEach((scaleIndex, order) => {
      this._strike(SCALE[scaleIndex], 0.75, order * 0.11);
    });
    this._strike(SCALE[8], 0.6, 0.62);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
  }
}
