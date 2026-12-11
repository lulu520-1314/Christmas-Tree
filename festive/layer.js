/**
 * 节日氛围层：把彩灯、许愿挂饰、星火特效和界面组装起来，并负责指针交互。
 *
 * 所有新增对象都挂在一个与原版树分组同步变换的 root 下，
 * 因此原版拖动旋转、自动旋转、切换形态时，氛围层会跟着一起动。
 */
import * as THREE from 'three';
import { Chimes } from './audio.js';
import { getBlessings, onBlessingsChange } from './blessings.js';
import { LIGHT_PALETTES } from './config.js';
import { Aura, RingWaves, Sparkles, createGlowTexture, createHaloSprite } from './effects.js';
import { FairyLights } from './lights.js';
import {
  ChristmasCard,
  HangingDecoration,
  ORNAMENT_KINDS,
  WishOrnament,
  inspectTree,
  planOrnamentLayout,
} from './ornaments.js';
import { TREE, damp, seededRandom, treeRadius } from './tree.js';

const STORAGE_KEY = 'shiguang-festive-v1';
const TAP_SLOP = 8; // 与原版判定「点击照片球」的位移阈值一致
const PHOTO_RADIUS = 58; // 原版判定「点中照片球」的屏幕像素半径

function readStored() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return Array.isArray(data.lit) ? data : {};
  } catch (error) {
    return {};
  }
}

/**
 * 在场景元素上登记指针监听。
 *
 * 必须在原版程序加载之前调用：原版也在同一个元素上监听 pointerup（用来打开照片），
 * 先登记的监听先执行，氛围层才能在点到挂饰时拦下这次点击。
 * 具体怎么响应由氛围层创建后通过 gate.handlers 提供。
 */
export function createPointerGate(element) {
  const gate = { element, handlers: {}, pointer: { x: 0, y: 0, inside: false, dirty: false, downX: 0, downY: 0, downTarget: null } };
  if (!element) return gate;
  const dispatch = (name) => (event) => gate.handlers[name]?.(event);
  element.addEventListener('pointermove', dispatch('move'), { capture: true });
  element.addEventListener('pointerleave', dispatch('leave'));
  element.addEventListener('pointerdown', dispatch('down'), { capture: true });
  element.addEventListener('pointerup', dispatch('up'), { capture: true });
  return gate;
}

export function createLayer(host, config, ui, gate) {
  const { scene, camera, renderer, tree } = host;
  const festive = config.festive;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const stored = readStored();
  const pointer = gate.pointer;
  let time = 0;
  let master = 0;
  let appear = 0;
  let showStartAt = 0;
  // 原版的曝光值，扫亮时先压暗再恢复
  const baseExposure = renderer.toneMappingExposure || 0.85;
  // 投影模式：投影仪黑位发灰，开启后整体提亮一档，并压深页面底色（底色规则见 festive.css）
  const PROJECTION_GAIN = 1.3;
  let exposureGain = 1;

  /** 把补偿倍数落到渲染器上。正在扫亮动画时先不动，动画结束会自己回到 base * gain。 */
  function applyExposureGain() {
    if (showStartAt === 0) renderer.toneMappingExposure = baseExposure * exposureGain;
    document.documentElement.classList.toggle('is-projection', exposureGain > 1);
  }

  /** 投影模式开关。默认关闭，记在本机，不影响平时的观感。 */
  function setupProjectionCompensation() {
    const toggle = document.getElementById('projection-boost');
    if (!toggle) return;
    const KEY = 'shiguang-projection-boost';
    let enabled = false;
    try {
      enabled = localStorage.getItem(KEY) === '1';
    } catch (error) {
      enabled = false;
    }
    const sync = () => {
      exposureGain = enabled ? PROJECTION_GAIN : 1;
      toggle.checked = enabled;
      applyExposureGain();
    };
    sync();
    toggle.addEventListener('change', () => {
      enabled = toggle.checked;
      try {
        localStorage.setItem(KEY, enabled ? '1' : '0');
      } catch (error) {
        /* 隐私模式下写不进去，本次仍然生效 */
      }
      sync();
    });
  }

  setupProjectionCompensation();

  const root = new THREE.Group();
  root.name = 'festive-layer';
  scene.add(root);

  const glowTexture = createGlowTexture();

  /* 原版有几组背景星尘的粒子尺寸偏大，飘到镜头前会变成一大块光斑。
     这里统一给点精灵设一个上限，既保留星尘，又不会突然掉下大块色块。 */
  const tameBigDust = () => {
    scene.traverse((object) => {
      if (!object.isPoints || !object.material) return;
      const material = object.material;
      if (typeof material.size === 'number' && material.size > 0.28) {
        material.size = 0.26;
        material.needsUpdate = true;
      }
    });
  };
  tameBigDust();

  /* ---------- 树干：跟场景一致的粒子质感（不用实体网格） ---------- */

  const trunkGroup = new THREE.Group();
  trunkGroup.name = 'festive-trunk';
  {
    const total = 1100;
    const positions = new Float32Array(total * 3);
    const colors = new Float32Array(total * 3);
    const random = seededRandom(20261226);
    const color = new THREE.Color();
    for (let i = 0; i < total; i++) {
      const along = random();
      let y;
      let radius;
      if (i < total * 0.82) {
        // 主干：上窄下宽的锥形，靠粒子堆出体积
        y = -3.12 - along * 0.95;
        radius = (0.3 + 0.22 * along) * (0.45 + 0.55 * random());
      } else {
        // 根脚：贴地往外散
        const spread = 0.4 + 0.36 * random();
        y = -4.08 + (spread - 0.4) * 0.55;
        radius = spread;
      }
      const angle = random() * Math.PI * 2;
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = y + (random() - 0.5) * 0.06;
      positions[i * 3 + 2] = Math.sin(angle) * radius;
      color.setHex(random() > 0.88 ? 0xffd9a0 : 0x8a6236);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({
      size: 0.095,
      map: glowTexture,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    trunkGroup.add(points);
  }
  root.add(trunkGroup);

  /* ---------- 背景星尘：让圣诞树 / 花环 / 爱心三页更满一点 ---------- */

  const dustGroup = new THREE.Group();
  dustGroup.name = 'festive-dust';
  scene.add(dustGroup);
  {
    const total = 900;
    const positions = new Float32Array(total * 3);
    const random = seededRandom(424242);
    for (let i = 0; i < total; i++) {
      const angle = random() * Math.PI * 2;
      const radius = 6.5 + random() * 7.5;
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = -5 + random() * 12;
      positions[i * 3 + 2] = Math.sin(angle) * radius * 0.75 - 1.5;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      size: 0.055,
      map: glowTexture,
      color: 0xffe6bf,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    dustGroup.add(points);
  }

  /* ---------- 星光云里的绿色礼物盒 ---------- */

  const cloudGroup = new THREE.Group();
  cloudGroup.name = 'festive-cloud-decor';
  scene.add(cloudGroup);
  const cloudGifts = [];
  {
    const green = new THREE.MeshStandardMaterial({ color: 0x2f6b4f, roughness: 0.55, metalness: 0.15 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd8b271, roughness: 0.3, metalness: 0.65 });
    const box = new THREE.BoxGeometry(0.52, 0.42, 0.52);
    const lid = new THREE.BoxGeometry(0.56, 0.09, 0.56);
    const band = new THREE.BoxGeometry(0.1, 0.44, 0.54);
    const band2 = new THREE.BoxGeometry(0.54, 0.44, 0.1);
    for (let i = 0; i < 6; i++) {
      const gift = new THREE.Group();
      gift.add(new THREE.Mesh(box, green));
      const lidMesh = new THREE.Mesh(lid, green);
      lidMesh.position.y = 0.24;
      gift.add(lidMesh);
      gift.add(new THREE.Mesh(band, gold), new THREE.Mesh(band2, gold));
      const knot = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), gold);
      knot.position.y = 0.3;
      gift.add(knot);
      gift.userData.phase = i * 1.1;
      gift.userData.baseY = Math.sin((i / 6) * Math.PI * 2 * 1.6) * 2.7;
      const angle = (i / 6) * Math.PI * 2 + 0.32;
      gift.position.set(Math.cos(angle) * 6.2, gift.userData.baseY, Math.sin(angle) * 3.9);
      gift.scale.setScalar(0.9 + (i % 3) * 0.12);
      cloudGroup.add(gift);
      cloudGifts.push(gift);
    }
  }

  const storedPalette = stored.palette;
  const lights = new FairyLights({
    palette: LIGHT_PALETTES.some((item) => item.id === storedPalette) ? storedPalette : festive.lightPalette,
    density: festive.lightDensity,
  });
  root.add(lights.group);
  const sparkles = new Sparkles();
  root.add(sparkles.points);
  const ringWaves = new RingWaves(glowTexture);
  root.add(ringWaves.group);
  const aura = new Aura(glowTexture);
  scene.add(aura.sprite);
  // 整树的柔光跟着灯色走，换色时观感差别更明显
  const tintAura = () => {
    const palette = LIGHT_PALETTES[lights.paletteIndex];
    aura.material.color.setHex(palette.colors[0]);
  };

  /* ---------- 挂饰 ---------- */

  // 原版自带的挂饰也纳入交互；新增的许愿挂饰避开它们与照片球落位
  const { decorationsGroup, photoGroups } = inspectTree(tree);
  const hanging = decorationsGroup ? decorationsGroup.children.map((mesh) => new HangingDecoration(mesh, reduced)) : [];
  const occupied = [
    ...hanging.map((item) => ({ x: item.mesh.position.x, y: item.mesh.position.y, z: item.mesh.position.z, radius: item.radius })),
    ...photoGroups.map((group) => ({ x: group.position.x, y: group.position.y, z: group.position.z, radius: 0.6, screenRadius: 1.4 })),
  ];
  const blessings = getBlessings(festive.blessings);
  const counts = {};
  for (const kind of Object.keys(ORNAMENT_KINDS)) counts[kind] = Array.isArray(blessings[kind]) ? blessings[kind].length : 0;
  const used = {};
  const wish = planOrnamentLayout(occupied, counts).map((slot) => {
    used[slot.kind] = (used[slot.kind] || 0) + 1;
    const ornament = new WishOrnament({
      id: `${slot.kind}-${used[slot.kind]}`,
      kind: slot.kind,
      y: slot.y,
      angle: slot.angle,
      blessing: blessings[slot.kind][used[slot.kind] - 1],
      glowTexture,
      reduced,
    });
    // 记住它是这类挂饰里的第几句，改祝福语时按序号回填
    ornament.index = used[slot.kind] - 1;
    root.add(ornament.anchor);
    return ornament;
  });

  // 卡片沿树身均匀绕一圈（每张相隔 90°），高度错开，避免全挤在同一侧
  const cardRandom = seededRandom(771225);
  const CARD_COUNT = 4;
  const cardBlessings = Array.isArray(blessings.card) ? blessings.card : [];
  const cards = Array.from({ length: CARD_COUNT }, (_, index) => {
    const angle = (index / CARD_COUNT) * Math.PI * 2 + 0.55 + (cardRandom() - 0.5) * 0.55;
    const y = -1.75 + (index * 3.1) / (CARD_COUNT - 1) + (cardRandom() - 0.5) * 0.3;
    const card = new ChristmasCard({
      id: `card-${index + 1}`,
      y,
      angle,
      variant: index % 3,
      blessing: cardBlessings[index % Math.max(1, cardBlessings.length)] || '圣诞快乐',
      reduced,
      glowTexture,
    });
    // 和许愿挂饰一样按序号回填祝福语
    card.index = index;
    root.add(card.anchor);
    return card;
  });
  const interactive = [...wish, ...cards];

  /** 左下便签墙：把已点亮的祝福同步过去 */
  const wallSnapshot = () =>
    interactive.filter((item) => item.lit).map((item) => ({ id: item.id, label: item.label, text: item.blessing }));
  const broadcastWall = () =>
    window.dispatchEvent(new CustomEvent('festive:blessings-restore', { detail: wallSnapshot() }));

  const decorationHalo = createHaloSprite(glowTexture, 0xffe9b8, 1);
  root.add(decorationHalo);
  const audio = new Chimes(stored.sound === undefined ? festive.sound : stored.sound);

  /* ---------- 灯光开关（页脚） ---------- */
  const LIGHTS_KEY = 'shiguang-lights';
  const lightToggle = document.getElementById('light-toggle');
  let lightsOn = true;
  try {
    lightsOn = localStorage.getItem(LIGHTS_KEY) !== 'off';
  } catch (error) {
    lightsOn = true;
  }
  const applyLights = () => {
    lights.enabled = lightsOn;
    aura.sprite.visible = lightsOn;
    if (lightToggle) {
      lightToggle.textContent = lightsOn ? '灯光 · 开' : '灯光 · 关';
      lightToggle.setAttribute('aria-pressed', String(lightsOn));
    }
  };
  lightToggle?.addEventListener('click', () => {
    lightsOn = !lightsOn;
    applyLights();
    try {
      localStorage.setItem(LIGHTS_KEY, lightsOn ? 'on' : 'off');
    } catch (error) {
      /* 忽略 */
    }
  });
  applyLights();
  ui.setPalette(LIGHT_PALETTES[lights.paletteIndex].id);
  // 告诉舞台层当前灯色，让左下角频谱跟着一起换色
  window.dispatchEvent(new CustomEvent('festive:palette', {
    detail: { id: LIGHT_PALETTES[lights.paletteIndex].id },
  }));

  // 恢复上次点亮的挂饰
  let litCount = 0;
  for (const item of interactive) {
    item.lit = stored.lit ? stored.lit.includes(item.id) : false;
    if (item.lit) {
      item.litValue = 1;
      litCount++;
    }
  }
  ui.setProgress(litCount, interactive.length);
  ui.setSound(audio.enabled);
  broadcastWall();

  const persist = () => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          lit: interactive.filter((item) => item.lit).map((item) => item.id),
          sound: audio.enabled,
          palette: LIGHT_PALETTES[lights.paletteIndex].id,
        }),
      );
    } catch (error) {
      /* 隐私模式下无法写入，不影响使用 */
    }
  };

  /* ---------- 点亮与收尾 ---------- */

  const center = new THREE.Vector3();

  function finale() {
    lights.flare();
    audio.playFinale();
    ui.showToast('许愿树', festive.finale, { hold: 6500, grand: true });
    // 从树尖到树底洒下一路星火
    for (let i = 0; i < 5; i++) {
      const y = 3.4 - i * 1.5;
      const angle = i * 2.4;
      const radius = treeRadius(y) * 0.8;
      window.setTimeout(() => {
        sparkles.burst(new THREE.Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius), {
          time,
          colors: [0xffd27a, 0xfff3d2, 0xff6a5c, 0x8ed0ff],
          count: 60,
          speed: 2.2,
        });
      }, i * 160);
    }
  }

  /** 点亮整棵树：整树先暗下去，再由树根往上逐渐变亮，沿途洒一串星火。 */
  function lightShow() {
    if (lights.showing) return;
    lights.startLightShow();
    audio.playStep(0);
    showStartAt = performance.now();
    // 与扫亮同向：树根先亮，星火也先在下半棵冒出来
    [0.45, 1.05, 1.65, 2.25].forEach((at, index) => {
      window.setTimeout(() => {
        const ratio = Math.min(1, Math.max(0, (at - 0.45) / 1.8));
        const y = TREE.bottom + 0.5 + ratio * (TREE.top - TREE.bottom) * 0.85;
        const radius = treeRadius(y) * 0.7;
        const angle = index * 2.1 + 0.6;
        sparkles.burst(new THREE.Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius), {
          time,
          colors: [0xffd27a, 0xfff3d2, 0x8ed0ff],
          count: 44,
          speed: 1.8,
        });
      }, at * 1000);
    });
  }

  /** 响应一次点到挂饰的点击。 */
  const CARD_STYLE = { label: '圣诞卡片', sparkle: [0xffd9a0, 0xfff3d2, 0xffb27a], halo: 0xffd9a0 };

  function activate(target) {
    if (target instanceof WishOrnament || target instanceof ChristmasCard) {
      center
        .copy(target.center)
        .applyQuaternion(target.anchor.quaternion)
        .add(target.anchor.position);
      const firstTime = target.light();
      const definition = ORNAMENT_KINDS[target.kind] || CARD_STYLE;
      sparkles.burst(center, { time, colors: definition.sparkle, count: firstTime ? 90 : 36, speed: firstTime ? 2.8 : 1.8 });
      ringWaves.spawn(center, definition.halo, { scale: firstTime ? 1.8 : 1.1 });
      audio.playStep(Math.max(0, litCount - (firstTime ? 1 : 0)));
      if (firstTime) {
        litCount++;
        persist();
        ui.setProgress(litCount, interactive.length);
        ui.showToast(`${target.label} · 第 ${litCount} 句祝福`, target.blessing);
        window.dispatchEvent(
          new CustomEvent('festive:blessing', {
            detail: { id: target.id, label: target.label, text: target.blessing },
          }),
        );
        if (litCount === interactive.length) finale();
      } else {
        ui.showToast(target.label, target.blessing);
      }
    } else {
      target.worldCenter(center);
      target.kick();
      sparkles.burst(center, { time, colors: [target.color, 0xfff3d2], count: 30, speed: 1.7 });
      audio.playTap();
      ui.showToast(target.label, '叮铃～轻轻摇了摇');
    }
  }

  /* ---------- 指针拾取 ---------- */

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const toLocal = new THREE.Matrix4();
  const localRay = new THREE.Ray();
  const sphere = new THREE.Sphere();
  const hit = new THREE.Vector3();
  const pickCenter = new THREE.Vector3();
  const worldPoint = new THREE.Vector3();
  const cameraLocal = new THREE.Vector3();
  let hovered = null;

  const shapeName = () => document.querySelector('.shape-dock button.selected')?.dataset.shape || 'tree';
  const isTreeShape = () => shapeName() === 'tree';

  /* 心形曲线的照片排布：原版按固定角速度取点，球一多就会堆在凹陷处；
     这里改成按弧长均匀铺在整条心形上。 */
  let heartPlan = null;
  function heartPoint(t) {
    const y = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * 0.23 + 0.4;
    return { x: Math.pow(Math.sin(t), 3) * 3.7, y, z: 0.7 };
  }
  const HEART_GAP = 0.62; // 顶部凹陷处留空，避免几颗球挤在缺口上
  function buildHeartPlan(count) {
    const samples = 720;
    const from = HEART_GAP;
    const to = Math.PI * 2 - HEART_GAP;
    const points = [];
    const lengths = [0];
    for (let i = 0; i <= samples; i++) {
      points.push(heartPoint(from + ((to - from) * i) / samples));
      if (i > 0) {
        const a = points[i - 1];
        const b = points[i];
        lengths.push(lengths[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
      }
    }
    const total = lengths[lengths.length - 1] || 1;
    const plan = [];
    for (let index = 0; index < count; index++) {
      const target = ((index + 0.5) / Math.max(1, count)) * total;
      let cursor = 0;
      while (cursor < samples - 1 && lengths[cursor + 1] < target) cursor++;
      const segment = lengths[cursor + 1] - lengths[cursor] || 1;
      const mix = (target - lengths[cursor]) / segment;
      const a = points[cursor];
      const b = points[cursor + 1];
      plan.push({ x: a.x + (b.x - a.x) * mix, y: a.y + (b.y - a.y) * mix, z: 0.7 });
    }
    return { count, plan };
  }
  function spreadHeartPhotos() {
    const visible = photoGroups.filter((group) => group.visible);
    if (!visible.length) return;
    if (!heartPlan || heartPlan.count !== visible.length) heartPlan = buildHeartPlan(visible.length);
    visible.forEach((group, index) => {
      const point = heartPlan.plan[index];
      if (point) group.position.set(point.x, point.y, point.z);
    });
  }

  function setHovered(target) {
    if (hovered === target) return;
    if (hovered) hovered.hovered = false;
    hovered = target;
    if (hovered) hovered.hovered = true;
    if (!hovered) ui.hideTooltip();
  }

  /** 把一个世界坐标点换算成页面像素坐标。 */
  function toScreen(point) {
    point.project(camera);
    return { x: (point.x * 0.5 + 0.5) * window.innerWidth, y: (-point.y * 0.5 + 0.5) * window.innerHeight, z: point.z };
  }

  /** 返回离指针最近的挂饰（许愿挂饰优先于原版挂饰），没有则返回 null。 */
  function raycastOrnaments() {
    const closest = (candidates, getCenter, getRadius, visible) => {
      let best = null;
      let bestDistance = Infinity;
      for (const candidate of candidates) {
        if (visible && !visible(candidate)) continue;
        sphere.center.copy(getCenter(candidate));
        sphere.radius = getRadius(candidate);
        if (!localRay.intersectSphere(sphere, hit)) continue;
        const distance = hit.distanceTo(localRay.origin);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = candidate;
        }
      }
      return best;
    };
    const nearestOrnament = closest(
      interactive,
      (item) => pickCenter.copy(item.center).applyQuaternion(item.anchor.quaternion).add(item.anchor.position),
      (item) => item.radius,
    );
    if (nearestOrnament) return nearestOrnament;
    if (!decorationsGroup || !decorationsGroup.visible) return null;
    return closest(hanging, (item) => item.worldCenter(pickCenter), (item) => item.radius, (item) => item.mesh.visible);
  }

  /**
   * 指针下有什么。
   * 原版把「离照片球屏幕中心 58 像素以内」都算作点击照片球，范围比挂饰大；
   * 两者重叠时，谁的中心离指针更近就归谁：照片球更近则返回 null，交给原版打开照片。
   */
  function pick() {
    if (!pointer.inside || master < 0.05 || !isTreeShape()) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((pointer.x - rect.left) / rect.width) * 2 - 1, -((pointer.y - rect.top) / rect.height) * 2 + 1);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    toLocal.copy(tree.matrixWorld).invert();
    localRay.origin.copy(raycaster.ray.origin).applyMatrix4(toLocal);
    localRay.direction.copy(raycaster.ray.direction).transformDirection(toLocal);

    let photoDistance = Infinity;
    for (const group of photoGroups) {
      if (!group.visible) continue;
      const screen = toScreen(worldPoint.copy(group.position).applyMatrix4(tree.matrixWorld));
      if (screen.z < 0 || screen.z > 1) continue;
      photoDistance = Math.min(photoDistance, Math.hypot(screen.x - pointer.x, screen.y - pointer.y));
    }

    const target = raycastOrnaments();
    if (!target) return null;
    if (photoDistance < PHOTO_RADIUS) {
      const screen =
        target instanceof WishOrnament || target instanceof ChristmasCard
          ? toScreen(
              worldPoint
                .copy(target.center)
                .applyQuaternion(target.anchor.quaternion)
                .add(target.anchor.position)
                .applyMatrix4(tree.matrixWorld),
            )
          : toScreen(target.worldCenter(worldPoint).applyMatrix4(tree.matrixWorld));
      // 挂饰的拾取球比可见部分大，比较时按 0.6 倍半径计，贴近视觉大小
      const targetDistance = Math.hypot(screen.x - pointer.x, screen.y - pointer.y) * 0.6;
      if (photoDistance < targetDistance) return null;
    }
    return target;
  }

  gate.handlers.move = (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.inside = true;
    pointer.dirty = true;
    // 按住后拖动超过阈值即为旋转，不再当作点击
    if (pointer.downTarget && Math.hypot(event.clientX - pointer.downX, event.clientY - pointer.downY) > TAP_SLOP) {
      pointer.downTarget = null;
    }
  };
  gate.handlers.leave = () => {
    pointer.inside = false;
    pointer.dirty = true;
  };
  gate.handlers.down = (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.inside = true;
    pointer.downX = event.clientX;
    pointer.downY = event.clientY;
    pointer.downTarget = pick();
    // 触屏没有悬停，按下时先给出反馈
    if (!canHover && pointer.downTarget) setHovered(pointer.downTarget);
  };
  gate.handlers.up = (event) => {
    const moved = Math.hypot(event.clientX - pointer.downX, event.clientY - pointer.downY);
    pointer.downTarget = null;
    if (moved >= TAP_SLOP) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.inside = true;
    pointer.dirty = true;
    const target = pick();
    if (!target) return; // 没点到挂饰，或照片球更近：交给原版处理

    // 点到了挂饰。原版排在后面的「点击照片球」处理不需要再执行，这里拦下这次事件；
    // 但旋转控件在 document 上等待同一个抬起事件来结束拖动，需要替它补发一份。
    event.stopImmediatePropagation();
    document.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        isPrimary: event.isPrimary,
        clientX: event.clientX,
        clientY: event.clientY,
        button: event.button,
        buttons: 0,
        bubbles: true,
      }),
    );
    activate(target);
  };

  /* ---------- 界面按钮 ---------- */

  ui.onSoundToggle(() => {
    audio.setEnabled(!audio.enabled);
    ui.setSound(audio.enabled);
    persist();
  });
  ui.onPaletteCycle(() => {
    lights.nextPalette();
    ui.setPalette(LIGHT_PALETTES[lights.paletteIndex].id);
    window.dispatchEvent(new CustomEvent('festive:palette', {
      detail: { id: LIGHT_PALETTES[lights.paletteIndex].id },
    }));
    tintAura();
    persist();
  });
  tintAura();
  ui.onReset(() => {
    for (const item of interactive) item.reset();
    litCount = 0;
    persist();
    ui.setProgress(0, interactive.length);
    window.dispatchEvent(new CustomEvent('festive:blessings-reset'));
    ui.showToast('许愿树', festive.hint);
  });
  ui.onLightUp(lightShow);

  // 设置栏里改了祝福语：立刻换掉挂饰上的句子，已点亮的也一样
  onBlessingsChange((next) => {
    for (const item of interactive) {
      item.setBlessing?.(next[item.kind]?.[item.index]);
    }
    broadcastWall();
  });

  /* ---------- 每帧更新 ---------- */

  const layer = {
    update(dt) {
      time += dt;
      root.position.copy(tree.position);
      root.quaternion.copy(tree.quaternion);
      root.scale.copy(tree.scale);

      const shape = shapeName();
      cloudGroup.position.copy(tree.position);
      cloudGroup.quaternion.copy(tree.quaternion);
      cloudGroup.scale.copy(tree.scale);
      dustGroup.visible = shape !== 'cloud';
      dustGroup.rotation.y = time * 0.02;
      cloudGroup.visible = shape === 'cloud';
      for (const gift of cloudGifts) {
        gift.position.y = reduced ? gift.userData.baseY : gift.userData.baseY + Math.sin(time * 0.6 + gift.userData.phase) * 0.16;
        gift.rotation.y = reduced ? 0 : time * 0.22 + gift.userData.phase;
      }

      const treeShape = shape === 'tree';
      master = damp(master, treeShape ? 1 : 0, 3, dt);
      root.visible = master > 0.01;
      aura.update(dt, time, treeShape);
      if (!root.visible) {
        if (hovered) setHovered(null);
        return;
      }

      lights.update(dt, time, treeShape);
      appear = damp(appear, 1, 4, dt);
      toLocal.copy(tree.matrixWorld).invert();
      cameraLocal.copy(camera.position).applyMatrix4(toLocal);
      for (const item of interactive) {
        item.faceCamera?.(cameraLocal, dt);
        item.update(dt, time, appear, cameraLocal);
      }
      const decorationsActive = master > 0.5 && !!decorationsGroup && decorationsGroup.visible;
      for (const item of hanging) item.update(dt, time, decorationsActive && item.mesh.visible);

      // 悬停判定每帧最多一次
      if (pointer.dirty) {
        pointer.dirty = false;
        setHovered(pick());
      }
      if (hovered && !decorationsActive && !(hovered instanceof WishOrnament) && !(hovered instanceof ChristmasCard)) setHovered(null);
      if (hovered) {
        // 原版在每次指针移动时都会把光标改回抓手，这里每帧覆盖一次
        if (gate.element) gate.element.style.cursor = 'pointer';
        if (canHover) {
          const isWish = hovered instanceof WishOrnament || hovered instanceof ChristmasCard;
        const hint = isWish ? (hovered.lit ? '再看一眼祝福' : '轻点，点亮祝福') : '轻点，让它摇一摇';
          ui.showTooltip(`${hovered.label} · ${hint}`, pointer.x, pointer.y);
        }
        if (hovered instanceof HangingDecoration) {
          hovered.worldCenter(decorationHalo.position);
          decorationHalo.material.opacity = 0.42 * hovered.hoverValue;
          decorationHalo.scale.setScalar(hovered.radius * 3.4);
        }
      }
      if (!(hovered instanceof HangingDecoration)) decorationHalo.material.opacity = 0;

      // 点亮整树时先把整个场景压暗（连原版的星芒、树顶星星一起），再随扫亮逐渐恢复
      if (showStartAt > 0) {
        const elapsed = (performance.now() - showStartAt) / 1000;
        const dark = 0.35;
        const sweep = 2.3;
        if (elapsed < dark) {
          renderer.toneMappingExposure = baseExposure * exposureGain * 0.16;
        } else {
          const ratio = Math.min(1, (elapsed - dark) / sweep);
          renderer.toneMappingExposure = baseExposure * exposureGain * (0.16 + 0.84 * Math.pow(ratio, 0.7));
          if (ratio >= 1) {
            renderer.toneMappingExposure = baseExposure * exposureGain;
            showStartAt = 0;
          }
        }
      } else if (renderer.toneMappingExposure !== baseExposure * exposureGain) {
        renderer.toneMappingExposure = baseExposure * exposureGain;
      }

      if (shapeName() === 'heart') spreadHeartPhotos();
      if (shape === 'cloud') {
        for (const group of photoGroups) {
          if (!group.visible) continue;
          const length = group.position.length();
          if (length > 0.001) group.position.multiplyScalar(1 + 0.04 / length);
        }
      }

      ringWaves.update(dt, root, camera);
      sparkles.update(time, renderer, camera);
    },
  };

  // 调试入口：地址栏带 ?debug 时可在控制台查看挂饰的屏幕位置与点亮状态
  if (new URLSearchParams(location.search).has('debug')) {
    window.__festive = layer;
    layer.debug = {
      ornaments: () =>
        interactive.map((item) => ({
          id: item.id,
          kind: item.kind,
          lit: item.lit,
          blessing: item.blessing,
          angle: item.angle ?? null,
          y: +item.anchor.position.y.toFixed(2),
        })),
      cards: () =>
        cards.map((card) => {
          const point = toScreen(card.anchor.getWorldPosition(worldPoint));
          return { variant: card.variant, x: Math.round(point.x), y: Math.round(point.y) };
        }),
      lightState: () => ({
        showing: lights.showing,
        master: +lights.master.toFixed(3),
        reveal: +lights.uniforms.uReveal.value.toFixed(3),
        palette: LIGHT_PALETTES[lights.paletteIndex].id,
        exposure: +renderer.toneMappingExposure.toFixed(3),
      }),
      camera: () => camera.position.toArray().map((value) => +value.toFixed(4)),
      screenPosition(id) {
        const item = interactive.find((entry) => entry.id === id);
        if (!item) return null;
        return toScreen(
          worldPoint
            .copy(item.center)
            .applyQuaternion(item.anchor.quaternion)
            .add(item.anchor.position)
            .applyMatrix4(tree.matrixWorld),
        );
      },
      photoScreens: () =>
        photoGroups.map((group) => toScreen(worldPoint.copy(group.position).applyMatrix4(tree.matrixWorld))),
    };
  }
  return layer;
}
