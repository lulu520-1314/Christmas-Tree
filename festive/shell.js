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

export function setupShell() {
  setupDock();
  setupFestive();
  setupGestureSwap();
  setupCaption();
}
