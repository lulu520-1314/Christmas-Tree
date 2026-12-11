/**
 * 页面外壳的小调整：形态栏折叠、场景说明文字。
 *
 * 原版把四种形态的英文小标题与中文说明写死在 app.bundle.js 里（压缩过、字符串是编码的），
 * 所以这里不改原文件，只在它写进 DOM 之后按需校正，原版逻辑照旧。
 */

const CAPTION_REPLACEMENTS = {
  '让美好，慢慢聚拢': '把心愿，挂上枝头',
};

const DOCK_KEY = 'shiguang-dock-collapsed';
const FESTIVE_KEY = 'shiguang-festive-collapsed';

function setupDock() {
  const dock = document.querySelector('.shape-dock');
  const toggle = document.getElementById('dock-toggle');
  if (!dock || !toggle) return;

  const apply = (collapsed) => {
    dock.classList.toggle('is-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? '展开形态栏' : '收起形态栏');
    toggle.setAttribute('title', collapsed ? '展开形态栏' : '收起形态栏');
    toggle.textContent = collapsed ? '›' : '‹';
  };

  let collapsed = false;
  try {
    collapsed = localStorage.getItem(DOCK_KEY) === '1';
  } catch (error) {
    collapsed = false;
  }
  apply(collapsed);

  toggle.addEventListener('click', () => {
    collapsed = !collapsed;
    apply(collapsed);
    try {
      localStorage.setItem(DOCK_KEY, collapsed ? '1' : '0');
    } catch (error) {
      /* 隐私模式下写不进去，本次仍然生效 */
    }
  });

  // 点形态按钮时顺手展开，省得收起来以后找不到
  dock.querySelectorAll('[data-shape]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!collapsed) return;
      collapsed = false;
      apply(false);
      try {
        localStorage.setItem(DOCK_KEY, '0');
      } catch (error) {
        /* 忽略 */
      }
    });
  });
}

// 左下角氛围栏折叠：收起后只留一个箭头键，状态记在本机
function setupFestive() {
  const bar = document.getElementById('festive-ui');
  const toggle = document.getElementById('festive-toggle');
  if (!bar || !toggle) return;

  const apply = (collapsed) => {
    bar.classList.toggle('is-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? '展开许愿栏' : '收起许愿栏';
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('title', label);
    toggle.textContent = collapsed ? '›' : '‹';
  };

  let collapsed = false;
  try {
    collapsed = localStorage.getItem(FESTIVE_KEY) === '1';
  } catch (error) {
    collapsed = false;
  }
  apply(collapsed);

  toggle.addEventListener('click', () => {
    collapsed = !collapsed;
    apply(collapsed);
    try {
      localStorage.setItem(FESTIVE_KEY, collapsed ? '1' : '0');
    } catch (error) {
      /* 隐私模式下写不进去，本次仍然生效 */
    }
  });
}

function setupCaption() {
  const description = document.getElementById('shape-description');
  if (!description) return;
  const fix = () => {
    const text = description.textContent || '';
    const next = CAPTION_REPLACEMENTS[text.trim()];
    if (next && next !== text) description.textContent = next;
  };
  new MutationObserver(fix).observe(description, { childList: true, characterData: true, subtree: true });
  fix();
}

/**
 * 手势「伸几根手指」→ 形态的原始映射是 1树 / 2云 / 3花环 / 4爱心。
 * 页面上的说明与按钮顺序是 树 / 云 / 爱心 / 花环，所以这里把 3 指和 4 指的结果对调：
 * 手势切到「花环」时立即改点「爱心」，切到「爱心」时改点「花环」。
 * 改点在 DOM 层完成，不碰原版的混淆代码；用户自己点按钮不受影响。
 */
function setupGestureSwap() {
  const dock = document.querySelector('.shape-dock');
  if (!dock) return;
  const swap = { ring: 'heart', heart: 'ring' };
  let lastUserClick = 0;
  let correcting = false;

  document.addEventListener(
    'click',
    (event) => {
      if (correcting) return; // 忽略我们自己的补正点击
      if (event.target.closest && event.target.closest('[data-shape]')) lastUserClick = performance.now();
    },
    true,
  );

  const apply = () => {
    if (correcting) return;
    const selected = dock.querySelector('button.selected');
    if (!selected || !selected.dataset.shape) return;
    const target = swap[selected.dataset.shape];
    if (!target) return;
    if (performance.now() - lastUserClick < 700) return; // 是用户自己点的，别动
    const button = dock.querySelector(`button[data-shape="${target}"]`);
    if (!button) return;
    correcting = true;
    button.click();
    window.setTimeout(() => {
      correcting = false;
    }, 140);
  };

  new MutationObserver(apply).observe(dock, {
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
  });
}

/**
 * 电脑端快捷键。
 *
 * 不重写任何逻辑，只去「点」页面上已有的按钮，所以按钮的选中态、文案、disabled
 * 都跟手动点击完全一致。触屏设备和窄屏不绑定，免得和软键盘、手势冲突。
 */
const SHORTCUT_KEYS = {
  1: { target: '[data-shape="tree"]', label: '圣诞树' },
  2: { target: '[data-shape="cloud"]', label: '星光云' },
  3: { target: '[data-shape="heart"]', label: '圣诞爱心' },
  4: { target: '[data-shape="ring"]', label: '圣诞花环' },
  p: { target: '#music-toggle', label: '音乐' },
  h: { target: '#guide-toggle', label: '手势指南' },
  l: { target: '#light-toggle', label: '灯光' },
  c: { target: '#festive-mode', label: '灯色' },
  y: { target: '#festive-sound', label: '音效' },
  r: { target: '#festive-reset', label: '重新点亮' },
  m: { target: '#motion', label: '自转' },
  f: { target: '#fullscreen', label: '全屏欣赏' },
  d: { target: '#media-toggle', label: '定制' },
  s: { target: '#settings-toggle', label: '画面设置' },
};

function setupShortcuts() {
  if (window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 760) return;

  const toast = document.createElement('div');
  toast.id = 'shortcut-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  document.body.appendChild(toast);
  let toastTimer = 0;
  const flash = (text) => {
    toast.textContent = text;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 1100);
  };

  const isField = (element) =>
    !!element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));
  const isControl = (element) =>
    !!element && element !== document.body && element.matches('button, a[href], summary, [tabindex]');

  const press = (selector) => {
    const button = document.querySelector(selector);
    if (!button || button.disabled) return false;
    button.click();
    return true;
  };

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // 正在输入或调滑杆时不抢键：事件目标和当前焦点都要看，CDP 与部分浏览器只给其中一个
    if (isField(event.target) || isField(document.activeElement)) return;
    // 查看照片时把方向键和 Esc 留给原版
    if (document.getElementById('photo-dialog')?.open) return;

    // 空格：自下而上点亮。焦点停在某个按钮上时交还给浏览器，别抢掉按钮自身的激活
    if (event.code === 'Space') {
      if (isControl(document.activeElement)) return;
      event.preventDefault();
      if (press('#festive-lightup')) flash('点亮 · 自下而上');
      return;
    }

    if (isControl(document.activeElement)) return;

    // G：手势开关，按当前状态在「开启」「关闭」之间切
    if (event.key === 'g' || event.key === 'G') {
      const stop = document.getElementById('stop');
      if (stop && !stop.disabled) {
        stop.click();
        flash('手势 · 关闭');
      } else if (press('#start')) {
        flash('手势 · 开启');
      }
      return;
    }

    const item = SHORTCUT_KEYS[event.key.toLowerCase()];
    if (!item) return;
    event.preventDefault();
    if (press(item.target)) flash(item.label);
  });
}

/**
 * 「只显示手部骨架」。
 *
 * 勾选时看骨架线框，取消勾选回到摄像头原始画面。显隐规则写在 christmas.css 的
 * html.is-skeleton-view 里，这里只负责把复选框状态同步成根节点上的类。
 */
function setupSkeletonView() {
  const box = document.getElementById('skeleton');
  if (!box) return;

  const apply = () => {
    document.documentElement.classList.toggle('is-skeleton-view', box.checked);
  };
  apply();
  box.addEventListener('change', apply);
}

/**
 * 「交换左右手标签」。
 *
 * hand-worker 里已经按「小窗镜像显示」的实际情况校正过一次手别，这个开关是给
 * 摄像头本身就输出镜像画面的设备用的，勾选后再换回去。
 *
 * 不改 worker：worker 的实例在混淆代码里，拿不到引用。这里包一层 Worker，
 * 在消息派发的最前面（早于原版 onmessage 注册的监听）把 handedness 里的
 * Left/Right 互换，事件对象是同一个，原处理器读到的就是换过的值。所以勾选、
 * 取消都即时生效，不用重开摄像头。
 */
function setupSwapHands() {
  const box = document.getElementById('swap-hands');
  if (!box || window.__shiguangSwapHandsPatched) return;
  const NativeWorker = window.Worker;
  if (typeof NativeWorker !== 'function') return;
  window.__shiguangSwapHandsPatched = true;

  const flip = (value, depth) => {
    if (depth > 4 || !value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      for (const item of value) flip(item, depth + 1);
      return value;
    }
    for (const key of Object.keys(value)) {
      const child = value[key];
      if (child === 'Left') value[key] = 'Right';
      else if (child === 'Right') value[key] = 'Left';
      else flip(child, depth + 1);
    }
    return value;
  };

  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', (event) => {
        if (!box.checked) return;
        try {
          Object.defineProperty(event, 'data', {
            value: flip(event.data, 0),
            configurable: true,
          });
        } catch (error) {
          /* 浏览器不允许改写事件数据时保持默认校正 */
        }
      });
    }
  };
}

/**
 * 在按钮上标出对应的快捷键。
 *
 * 用 data-key + CSS ::after 而不是插入子节点，是因为原版会重写部分按钮的
 * textContent（音乐按钮的 ▶/❚❚、灯色文字），插入的子节点会被冲掉。
 */
const KEY_HINTS = [
  ['[data-shape="tree"]', '1'],
  ['[data-shape="cloud"]', '2'],
  ['[data-shape="heart"]', '3'],
  ['[data-shape="ring"]', '4'],
  ['#festive-lightup', '空格'],
  ['#festive-reset', 'R'],
  ['#music-toggle', 'P'],
  ['#guide-toggle', 'H'],
  ['#light-toggle', 'L'],
  ['#festive-mode', 'C'],
  ['#festive-sound', 'Y'],
  ['#motion', 'M'],
  ['#start', 'G'],
  ['#stop', 'G'],
  ['#fullscreen', 'F'],
  ['#media-toggle', 'D'],
  ['#settings-toggle', 'S'],
];

function setupKeyHints() {
  // 快捷键本身只在桌面端绑定，触屏就不标了
  if (window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 760) return;
  for (const [selector, key] of KEY_HINTS) {
    const button = document.querySelector(selector);
    if (button) button.dataset.key = key;
  }
}

export function setupShell() {
  setupDock();
  setupFestive();
  setupGestureSwap();
  setupCaption();
  setupSkeletonView();
  setupSwapHands();
  setupKeyHints();
  setupShortcuts();
}
