/**
 * 左下角展示区：背景音乐频谱 + 祝福便签墙。
 *
 * 频谱直接读 spectrum.js 暴露的 AnalyserNode 数据；便签墙监听氛围层发出的
 * 「点亮/恢复/重置」事件，点击「↺ 重新点亮」时整面墙会一起消失。
 */
import { readSpectrum } from './spectrum.js';

const MAX_NOTES = 13;

export function createStage() {
  const canvas = document.getElementById('spectrum');
  const wall = document.getElementById('blessing-wall');
  if (!canvas || !wall) return { addNote() {}, clearWall() {}, restoreWall() {} };

  const context = canvas.getContext('2d');
  const notes = new Map();
  const audioEl = document.getElementById('media-audio-el');
  let playing = false;

  /* ---------- 频谱 ---------- */

  let width = 0;
  let height = 0;
  const bars = 42;
  const levels = new Float32Array(bars);

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth || 420;
    height = canvas.clientHeight || 56;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  resize();
  window.addEventListener('resize', resize);

  function drawBars() {
    context.clearRect(0, 0, width, height);
    if (!playing) return;
    const data = readSpectrum();
    if (!data) return;
    const step = width / bars;
    const gradient = context.createLinearGradient(0, height, 0, 0);
    gradient.addColorStop(0, 'rgba(160,116,52,0.85)');
    gradient.addColorStop(0.55, 'rgba(226,186,116,0.9)');
    gradient.addColorStop(1, 'rgba(255,240,203,0.95)');
    context.fillStyle = gradient;
    context.shadowColor = 'rgba(244,218,163,0.35)';
    context.shadowBlur = 10;
    for (let i = 0; i < bars; i++) {
      // 低频段更活跃，取对数分布让形状更好看
      const position = Math.pow(i / bars, 1.35);
      const bin = Math.min(data.length - 1, Math.floor(2 + position * (data.length * 0.72)));
      const value = data[bin] / 255;
      levels[i] += (value - levels[i]) * 0.28;
      const barHeight = Math.max(1.5, levels[i] * (height - 6));
      const x = i * step + step * 0.18;
      const w = step * 0.64;
      context.fillRect(x, height - barHeight, w, barHeight);
    }
    context.shadowBlur = 0;
  }

  let frame = 0;
  let last = 0;
  function loop(now) {
    frame = requestAnimationFrame(loop);
    if (now - last < 32) return; // 约 30fps，省电
    last = now;
    if (document.hidden) return;
    drawBars();
  }

  if (audioEl) {
    const sync = () => {
      playing = !audioEl.paused && !audioEl.ended;
      canvas.classList.toggle('is-live', playing);
      if (!playing) context.clearRect(0, 0, width, height);
    };
    audioEl.addEventListener('play', sync);
    audioEl.addEventListener('playing', sync);
    audioEl.addEventListener('pause', sync);
    audioEl.addEventListener('ended', sync);
  }

  frame = requestAnimationFrame(loop);

  /* ---------- 祝福便签墙 ---------- */

  function addNote(detail) {
    if (!detail || !detail.text) return;
    const id = detail.id || detail.text;
    if (notes.has(id)) return;
    if (notes.size >= MAX_NOTES) {
      const oldest = notes.keys().next().value;
      notes.get(oldest)?.remove();
      notes.delete(oldest);
    }
    const note = document.createElement('span');
    note.className = 'blessing-note';
    note.dataset.id = id;
    const kind = document.createElement('small');
    kind.textContent = detail.label || '祝福';
    const text = document.createElement('b');
    text.textContent = detail.text;
    note.append(kind, text);
    wall.append(note);
    notes.set(id, note);
    // 触发一次入场动画
    requestAnimationFrame(() => note.classList.add('is-in'));
  }

  function clearWall() {
    for (const note of notes.values()) {
      note.classList.remove('is-in');
      window.setTimeout(() => note.remove(), 320);
    }
    notes.clear();
  }

  function restoreWall(list) {
    clearWall();
    (Array.isArray(list) ? list : []).forEach(addNote);
  }

  window.addEventListener('festive:blessing', (event) => addNote(event.detail));
  window.addEventListener('festive:blessings-restore', (event) => restoreWall(event.detail));
  window.addEventListener('festive:blessings-reset', clearWall);

  return {
    addNote,
    clearWall,
    restoreWall,
    stop() {
      cancelAnimationFrame(frame);
    },
  };
}
