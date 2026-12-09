/**
 * 氛围层的页面界面：点亮进度、灯色与音效开关、祝福提示、悬停标签。
 * 元素写在 index.html 里，这里只负责读写它们的状态。
 */
import { LIGHT_PALETTES } from './config.js';

export function createUI({ sound, palette, hint }) {
  const root = document.getElementById('festive-ui');
  if (!root) return null;
  const progress = document.getElementById('festive-progress');
  const hintElement = document.getElementById('festive-hint');
  const modeButton = document.getElementById('festive-mode');
  const lightUpButton = document.getElementById('festive-lightup');
  const soundButton = document.getElementById('festive-sound');
  const resetButton = document.getElementById('festive-reset');
  const toast = document.getElementById('festive-toast');
  const toastKind = document.getElementById('festive-toast-kind');
  const toastText = document.getElementById('festive-toast-text');
  const tooltip = document.getElementById('festive-tooltip');

  let toastTimer = 0;
  let currentPalette = LIGHT_PALETTES.some((item) => item.id === palette) ? palette : LIGHT_PALETTES[0].id;
  if (hintElement && hint) hintElement.textContent = hint;

  const ui = {
    /** 切换灯光配色，按 LIGHT_PALETTES 的顺序循环。 */
    nextPalette() {
      const index = LIGHT_PALETTES.findIndex((item) => item.id === currentPalette);
      const next = LIGHT_PALETTES[(index + 1) % LIGHT_PALETTES.length];
      ui.setPalette(next.id);
      return next.id;
    },
    setPalette(value) {
      const palette = LIGHT_PALETTES.find((item) => item.id === value) || LIGHT_PALETTES[0];
      currentPalette = palette.id;
      if (modeButton) modeButton.textContent = `灯色 · ${palette.label}`;
    },
    setProgress(lit, total) {
      if (progress) progress.textContent = lit >= total ? `许愿树已点亮 ${total} 颗` : `已点亮 ${lit} / ${total}`;
      if (hintElement && hint) {
        hintElement.textContent = lit >= total ? '祝福已全部点亮' : hint;
      }
    },
    setSound(enabled) {
      if (soundButton) {
        soundButton.setAttribute('aria-pressed', String(enabled));
        soundButton.setAttribute('aria-label', enabled ? '关闭音效' : '开启音效');
        soundButton.classList.toggle('is-off', !enabled);
      }
    },
    /** 显示一句提示。kind 是小标题（挂饰名），text 是正文（祝福）。 */
    showToast(kind, text, { hold = 3400, grand = false } = {}) {
      if (!toast) return;
      toastKind.textContent = kind;
      toastText.textContent = text;
      toast.classList.toggle('is-grand', grand);
      toast.classList.remove('is-visible');
      // 重新触发进入动画
      void toast.offsetWidth;
      toast.classList.add('is-visible');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove('is-visible'), hold);
    },
    showTooltip(text, x, y) {
      if (!tooltip) return;
      tooltip.textContent = text;
      tooltip.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y + 18)}px)`;
      tooltip.classList.add('is-visible');
    },
    hideTooltip() {
      if (tooltip) tooltip.classList.remove('is-visible');
    },
    onSoundToggle(callback) {
      soundButton?.addEventListener('click', callback);
    },
    onPaletteCycle(callback) {
      modeButton?.addEventListener('click', callback);
    },
    onLightUp(callback) {
      lightUpButton?.addEventListener('click', callback);
    },
    onReset(callback) {
      resetButton?.addEventListener('click', callback);
    },
  };

  ui.setSound(sound);
  ui.setPalette(currentPalette);
  return ui;
}
