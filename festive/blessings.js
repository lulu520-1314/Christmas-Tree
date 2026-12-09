/**
 * 许愿挂饰上的祝福语。
 *
 * 默认文案写在 custom-config.json 的 festive.blessings 里；用户在设置栏改过的句子
 * 存在 localStorage，读的时候覆盖默认值。改动通过订阅通知氛围层实时生效。
 */

const KEY = 'shiguang-blessings-v1';

export const BLESSING_KINDS = Object.freeze([
  { id: 'snowflake', label: '雪花' },
  { id: 'candy', label: '拐杖糖' },
  { id: 'star', label: '星星' },
  { id: 'card', label: '圣诞卡片' },
]);

const listeners = new Set();

function clone(source) {
  const out = {};
  for (const { id } of BLESSING_KINDS) {
    out[id] = Array.isArray(source?.[id]) ? source[id].slice() : [];
  }
  return out;
}

function readStored() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || 'null');
    return data && typeof data === 'object' ? data : null;
  } catch (error) {
    return null;
  }
}

/** 合并默认文案与用户改动，保持每种挂饰的句数不变。 */
export function getBlessings(fallback) {
  const base = clone(fallback);
  const stored = readStored();
  if (!stored) return base;
  for (const { id } of BLESSING_KINDS) {
    const saved = stored[id];
    if (!Array.isArray(saved)) continue;
    base[id] = base[id].map((text, index) => (typeof saved[index] === 'string' && saved[index].trim() ? saved[index] : text));
  }
  return base;
}

function emit(blessings) {
  for (const listener of listeners) {
    try {
      listener(blessings);
    } catch (error) {
      console.error('[拾光圣诞 · 祝福语] 通知失败', error);
    }
  }
}

export function setBlessings(next) {
  const merged = clone(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(merged));
  } catch (error) {
    /* 隐私模式下写不进去，本次仍然立即生效 */
  }
  emit(merged);
}

export function resetBlessings(fallback) {
  try {
    localStorage.removeItem(KEY);
  } catch (error) {
    /* 忽略 */
  }
  const base = clone(fallback);
  emit(base);
  return base;
}

export function onBlessingsChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
