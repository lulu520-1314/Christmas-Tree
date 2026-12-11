/**
 * 背景音乐的频谱入口。
 *
 * 只在这里创建一次 AudioContext：一旦把 <audio> 接到 AnalyserNode，
 * 后续所有播放都必须走这条链路，否则会没声音，所以由 media.js 在首次播放时调用 attachAudio()。
 */

let context = null;
let analyser = null;
let data = null;
let attached = null;

/** 手机端频谱本来就是隐藏的，不接 AnalyserNode，避免 Safari 把声音吞掉。 */
function needsSpectrum() {
  if (typeof window.matchMedia !== 'function') return true;
  return !window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
}

/** 把音频元素接到分析节点上（只接一次）。返回 analyser，失败返回 null。 */
export function attachAudio(audio) {
  if (!audio || !needsSpectrum()) return null;
  if (analyser && attached === audio) return analyser;
  if (attached) return analyser;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    context = new AudioCtor();
    const source = context.createMediaElementSource(audio);
    analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.82;
    source.connect(analyser);
    analyser.connect(context.destination);
    data = new Uint8Array(analyser.frequencyBinCount);
    attached = audio;
    return analyser;
  } catch (error) {
    // 某些环境下 createMediaElementSource 会失败，这时保留原有播放（无频谱）
    analyser = null;
    context = null;
    return null;
  }
}

/** 用户点击播放时恢复上下文（浏览器自动播放策略要求）。 */
export function resumeAudio() {
  if (context && context.state === 'suspended') {
    context.resume().catch(() => {});
  }
}

/** 当前频谱数据；没有接入时返回 null。 */
export function readSpectrum() {
  if (!analyser) return null;
  analyser.getByteFrequencyData(data);
  return data;
}

/** 是否已经接上分析节点。 */
export function spectrumReady() {
  return Boolean(analyser);
}
