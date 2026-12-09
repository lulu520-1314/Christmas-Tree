/**
 * 节日氛围层的配置。
 *
 * 读取页面同目录下 custom-config.json 的 festive 段（由拾光圣诞的部署脚本一并维护），
 * 与默认值合并。原版程序只识别它自己的字段，festive 段对它没有影响。
 */

/** 灯光配色：面板上的「灯色」按钮循环切换，颜色差别一眼能看出来。 */
export const LIGHT_PALETTES = Object.freeze([
  { id: 'warm', label: '暖金', colors: [0xffd27a, 0xff6a5c, 0xfff3d2, 0x8ed0ff] },
  { id: 'ruby', label: '红白', colors: [0xff5a4a, 0xfff2e6, 0xff8f7d, 0xffffff] },
  { id: 'ice', label: '冰蓝', colors: [0x9fd8ff, 0xe8f6ff, 0x6fb6ff, 0xffffff] },
  { id: 'rose', label: '玫瑰金', colors: [0xffb3c1, 0xffd9c9, 0xff8fa8, 0xfff0d0] },
]);

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  sound: true,
  lightPalette: 'warm', // LIGHT_PALETTES 中的 id
  lightDensity: 1, // 0.6 - 1.4，灯泡密度
  hint: '轻点挂饰，点亮祝福',
  blessings: {
    snowflake: ['愿你被这个世界温柔以待', '平安喜乐，得偿所愿', '初雪已至，好事将近'],
    candy: ['日子很甜，好运连连', '把烦恼嚼碎，咽下去都是糖', '愿你眼里有光，心里有糖'],
    star: ['你是自己的星星，无需借谁的光', '所愿皆成真，所行皆坦途', '今晚的星光，只为你而亮'],
    card: ['愿这张卡片，替我抱抱你', '圣诞快乐，也愿你被人惦记', '把今年的温柔，都寄给你', '愿你拆开的每个愿望，都不会落空'],
  },
  finale: '圣诞快乐！愿所有美好，都如约而至',
});

function merge(base, extra) {
  if (Array.isArray(base)) return Array.isArray(extra) && extra.length ? extra.slice() : base.slice();
  if (base && typeof base === 'object') {
    const out = {};
    for (const key of Object.keys(base)) out[key] = merge(base[key], extra && typeof extra === 'object' ? extra[key] : undefined);
    return out;
  }
  return extra === undefined || extra === null || typeof extra !== typeof base ? base : extra;
}

/** 读取配置；网络或格式问题时退回默认值，保证页面照常可用。 */
export async function loadConfig() {
  let data = {};
  try {
    // 用模块地址推导配置路径：放在 GitHub Pages 的 /仓库名/ 子目录下也能取到
    const url = new URL('../custom-config.json', import.meta.url);
    const response = await fetch(url, { cache: 'no-store' });
    if (response.ok) data = await response.json();
  } catch (error) {
    data = {};
  }
  const festive = merge(DEFAULT_CONFIG, data && typeof data === 'object' ? data.festive : {});
  return { theme: typeof data.theme === 'string' ? data.theme : 'classic', festive };
}
