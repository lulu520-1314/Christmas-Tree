/**
 * 拾光圣诞 · 节日氛围层入口。
 *
 * 页面在原版 app.bundle.js 之前加载本文件。配置读完后，给原版的画面合成装上每帧回调，
 * 拿到场景与相机后再创建氛围层（彩灯、许愿挂饰、星火与界面）。
 * 任何一步出错都只会在控制台留下一条信息，原版圣诞树照常运行。
 */
import { resolveHost, installFrameHook } from './bridge.js?v=20261211d';
import { loadConfig } from './config.js?v=20261211d';
import { createLayer, createPointerGate } from './layer.js?v=20261211d';
import { createMediaPanel } from './media.js?v=20261211d';
import { setupShell } from './shell.js?v=20261211d';
import { createStage } from './stage.js?v=20261211d';
import { createUI } from './ui.js?v=20261211d';

// 必须在原版程序加载之前登记指针监听（原因见 createPointerGate 的注释），所以放在最外层同步执行
const gate = createPointerGate(document.getElementById('scene'));
setupShell();
const stage = createStage();

// 原版会用绝对路径（/custom-config.json 等）读配置。放到 GitHub Pages 的 /仓库名/ 子目录下
// 这些请求会 404，这里在它之前把根路径请求改写成相对路径，页面就能放任意子目录。
(() => {
  const rooted = /^\/(custom-config\.json|public\/|hand-worker\.bundle\.js|vendor\/)/;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      if (typeof url === 'string' && rooted.test(url)) return nativeFetch(url.slice(1), init);
    } catch (error) {
      /* 交给原生 fetch 处理 */
    }
    return nativeFetch(input, init);
  };
})();

async function start() {
  const config = await loadConfig();
  const ui = config.festive.enabled
    ? createUI({
        sound: config.festive.sound,
        palette: config.festive.lightPalette,
        hint: config.festive.hint,
      })
    : null;

  // 设置栏（照片与音乐）独立于氛围层：即使彩灯挂饰出问题，这里也能照常用
  createMediaPanel({ notify: (text) => ui?.showToast('设置', text, { hold: 2800 }) });

  if (!ui) return;

  let host = null;
  let layer = null;
  let last = performance.now();
  const uninstall = installFrameHook((composer) => {
    const now = performance.now();
    // 标签页切回时时间差会很大，限制单步时长避免动画跳变
    const deltaTime = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (!host) {
      host = resolveHost(composer);
      if (!host) return;
      try {
        layer = createLayer(host, config, ui, gate);
      } catch (error) {
        // 氛围层创建失败时彻底退出，避免每帧重复报错，原版圣诞树不受影响
        console.error('[拾光圣诞 · 节日氛围层] 创建失败', error);
        uninstall();
        return;
      }
      document.getElementById('festive-ui')?.classList.add('is-ready');
    }
    layer.update(deltaTime);
  });
}

start().catch((error) => console.error('[拾光圣诞 · 节日氛围层] 未能启动', error));
