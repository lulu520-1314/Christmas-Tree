/**
 * 左下角展示区：背景音乐频谱 + 祝福便签墙。
 *
 * 频谱直接读 spectrum.js 暴露的 AnalyserNode 数据；便签墙监听氛围层发出的
 * 「点亮/恢复/重置」事件，点击「↺ 重新点亮」时整面墙会一起消失。
 */
import { readSpectrum } from './spectrum.js';

const MAX_NOTES = 13;

/**
 * 频谱配色跟随灯串的四种灯色，不另起一套色盘。
 * deep 是底部填充，mid 是曲线主体，tip 是顶部亮线与峰值光点，spark 是逸出星火。
 */
const TINTS = Object.freeze({
  warm: { deep: '#6d4a1f', mid: '#e0b46c', tip: '#fff0c6', spark: '#ffe0ae' },
  ruby: { deep: '#6f241d', mid: '#ff8a76', tip: '#fff2e6', spark: '#ffd6c6' },
  ice: { deep: '#1d4460', mid: '#8ec9ff', tip: '#eaf6ff', spark: '#f2faff' },
  rose: { deep: '#6f3442', mid: '#ffb3c1', tip: '#fff0d0', spark: '#ffe6dc' },
});

/** #rrggbb 转成带透明度的 rgba，省得每个色值都手写一遍。 */
function alpha(hex, value) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${value})`;
}

/** 把一串点连成 Catmull-Rom 平滑曲线（以三次贝塞尔表达），不自己 beginPath。 */
function traceCurve(context, points) {
  if (!points.length) return;
  context.moveTo(points[0].x, points[0].y);
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    context.bezierCurveTo(
      p1.x + (p2.x - p0.x) / 6,
      p1.y + (p2.y - p0.y) / 6,
      p2.x - (p3.x - p1.x) / 6,
      p2.y - (p3.y - p1.y) / 6,
      p2.x,
      p2.y,
    );
  }
}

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

  // 拖尾：保留最近几帧的形状，越旧越淡，形成一层"余晖"
  const TRAIL_FRAMES = 7;
  const trail = [];
  let tint = TINTS.warm;

  // 星火池：数量固定，不做无限增长，低端机也不会掉帧
  const sparks = Array.from({ length: 16 }, () => ({ life: 0, span: 1, x: 0, y: 0, vx: 0, vy: 0, size: 1 }));
  let sparkBudget = 0;

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth || 420;
    height = canvas.clientHeight || 56;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    trail.length = 0;
  }

  resize();
  window.addEventListener('resize', resize);

  /** 把 42 个电平值变成曲线上的点，两端留一点内边距。
      静音频段会拉出一条死平线，所以叠一层极轻微的呼吸起伏，让平静时也在缓缓动。 */
  function pointsFor(values, phase) {
    const pad = 3;
    const step = (width - pad * 2) / (bars - 1);
    const span = height - pad * 2;
    const points = new Array(bars);
    for (let i = 0; i < bars; i++) {
      // 静音频段会拉出一条死平线，叠两层不同速度的正弦让平静时也缓缓起伏
      const idle = (Math.sin(phase + i * 0.55) * 0.5 + Math.sin(phase * 0.62 + i * 1.17) * 0.5) * 0.5 + 0.5;
      points[i] = {
        x: pad + i * step,
        y: height - pad - Math.max(1, (values[i] + idle * 0.055) * span),
      };
    }
    return points;
  }

  /** 在曲线上挑几处局部高点，作为星火的诞生位置。 */
  function spawnSpark(points) {
    const index = 1 + Math.floor(Math.random() * (points.length - 2));
    const point = points[index];
    const depth = (height - point.y) / height;
    if (depth < 0.28) return; // 太矮的位置不冒星火，免得贴底打转
    const slot = sparks.find((item) => item.life <= 0);
    if (!slot) return;
    slot.span = 0.55 + Math.random() * 0.5;
    slot.life = slot.span;
    slot.x = point.x + (Math.random() - 0.5) * 6;
    slot.y = point.y - 1;
    slot.vx = (Math.random() - 0.5) * 14;
    slot.vy = -(10 + Math.random() * 22);
    slot.size = 1 + Math.random() * 1.4;
  }

  function drawSparks(dt) {
    sparkBudget += dt;
    for (const spark of sparks) {
      if (spark.life <= 0) continue;
      spark.life -= dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += 26 * dt; // 微微减速，飘起来更慢
      spark.vx *= 0.96;
      if (spark.life <= 0) continue;
      const fade = Math.min(1, spark.life / (spark.span * 0.6));
      context.fillStyle = alpha(tint.spark, 0.85 * fade);
      context.beginPath();
      context.arc(spark.x, spark.y, spark.size * fade, 0, Math.PI * 2);
      context.fill();
    }
  }

  function drawSpectrum(dt) {
    context.clearRect(0, 0, width, height);
    if (!playing) return;
    const data = readSpectrum();
    if (!data) return;

    for (let i = 0; i < bars; i++) {
      // 低频段更活跃，取对数分布让形状更好看
      const position = Math.pow(i / (bars - 1), 1.35);
      const bin = Math.min(data.length - 1, Math.floor(2 + position * (data.length * 0.72)));
      levels[i] += (data[bin] / 255 - levels[i]) * 0.3;
    }

    trail.push(Float32Array.from(levels));
    if (trail.length > TRAIL_FRAMES) trail.shift();

    const phase = (performance.now() / 1000) * 1.6;
    context.lineJoin = 'round';
    context.lineCap = 'round';

    // 拖尾：从旧到新逐层加重，形成光的余晖
    for (let i = 0; i < trail.length - 1; i++) {
      const ratio = (i + 1) / trail.length;
      context.beginPath();
      traceCurve(context, pointsFor(trail[i], phase));
      context.strokeStyle = alpha(tint.mid, 0.03 + ratio * 0.13);
      context.lineWidth = 0.9 + ratio * 1.1;
      context.stroke();
    }

    const points = pointsFor(levels, phase);

    // 曲线下方的填充：贴着底部最暗，向上逐渐透明
    const fill = context.createLinearGradient(0, height, 0, 0);
    fill.addColorStop(0, alpha(tint.deep, 0.62));
    fill.addColorStop(0.55, alpha(tint.mid, 0.24));
    fill.addColorStop(1, alpha(tint.tip, 0.06));
    context.beginPath();
    traceCurve(context, points);
    context.lineTo(width - 3, height);
    context.lineTo(3, height);
    context.closePath();
    context.fillStyle = fill;
    context.fill();

    // 顶部亮线：中间偏亮，两端收一点，避免左右边缘"断头"
    const line = context.createLinearGradient(0, 0, width, 0);
    line.addColorStop(0, alpha(tint.mid, 0.5));
    line.addColorStop(0.5, alpha(tint.tip, 0.96));
    line.addColorStop(1, alpha(tint.mid, 0.5));
    context.strokeStyle = line;
    context.lineWidth = 1.6;
    context.shadowColor = alpha(tint.tip, 0.45);
    context.shadowBlur = 7;
    context.beginPath();
    traceCurve(context, points);
    context.stroke();
    context.shadowBlur = 0;

    // 峰值光点：只有明显的高处才点一颗，多了就成噪点
    context.fillStyle = alpha(tint.tip, 0.9);
    for (let i = 1; i < bars - 1; i++) {
      if (levels[i] < 0.52) continue;
      if (levels[i] < levels[i - 1] || levels[i] < levels[i + 1]) continue;
      context.beginPath();
      context.arc(points[i].x, points[i].y, 1.6, 0, Math.PI * 2);
      context.fill();
    }

    // 星火：平均每秒冒两颗左右
    if (sparkBudget > 0.42 + Math.random() * 0.3) {
      sparkBudget = 0;
      spawnSpark(points);
    }
    drawSparks(dt);
  }

  let frame = 0;
  let last = 0;
  function loop(now) {
    frame = requestAnimationFrame(loop);
    if (now - last < 32) return; // 约 30fps，省电
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0.033;
    last = now;
    if (document.hidden) return;
    drawSpectrum(dt);
  }

  if (audioEl) {
    const sync = () => {
      playing = !audioEl.paused && !audioEl.ended;
      canvas.classList.toggle('is-live', playing);
      if (playing) return;
      // 停下来的瞬间把余晖、星火一起收干净，免得画面停在半截
      context.clearRect(0, 0, width, height);
      trail.length = 0;
      levels.fill(0);
      for (const spark of sparks) spark.life = 0;
    };
    audioEl.addEventListener('play', sync);
    audioEl.addEventListener('playing', sync);
    audioEl.addEventListener('pause', sync);
    audioEl.addEventListener('ended', sync);
  }

  // 灯色切换时频谱跟着换色，像同一套灯长出来的
  window.addEventListener('festive:palette', (event) => {
    const id = event?.detail?.id;
    if (id && TINTS[id]) tint = TINTS[id];
  });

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
