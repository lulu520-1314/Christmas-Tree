/**
 * 可交互的挂饰。
 *
 * 三类对象：
 * - WishOrnament：氛围层新增的「许愿挂饰」（雪花、拐杖糖、星星），点击后点亮并送出一句祝福；
 * - ChristmasCard：挂在树上的贺卡，同样能悬停、点击点亮并送出一句祝福；
 * - HangingDecoration：原版自带的挂饰（蝴蝶结、彩球、礼物盒、铃铛）。
 *   原版每帧都会按 userData.treePose 摆放这些挂饰，这里只改写 treePose 里的
 *   旋转与尺寸，挂饰就会随悬停、点击自然地放大和摇摆，不会和原版动画互相覆盖。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createHaloSprite } from './effects.js';
import { createSpring, damp, facingAngle, seededRandom, surfacePoint, treeRadius } from './tree.js';

const TAU = Math.PI * 2;

/** 许愿挂饰的种类：悬挂长度、拾取半径、星火配色；scale 是视觉缩放（缺省为 1）。 */
export const ORNAMENT_KINDS = Object.freeze({
  snowflake: { label: '雪花', reach: 0.96, radius: 0.56, sparkle: [0xdff4ff, 0x9fd4ff, 0xffffff], halo: 0x8fd0ff },
  candy: { label: '拐杖糖', reach: 0.98, radius: 0.6, sparkle: [0xff6a5c, 0xfff3e6, 0xffc9b8], halo: 0xff8f80 },
  // 树身上的星星缩到 3/4（树顶那颗是原版模型，不走这里），拾取半径保持不变
  star: {
    label: '星星',
    reach: 0.98,
    radius: 0.6,
    scale: 0.75,
    sparkle: [0xffd27a, 0xfff3d2, 0xf7a84a],
    halo: 0xffd27a,
  },
});

const DECORATION_LABELS = Object.freeze({ bow: '蝴蝶结', bauble: '彩球', gift: '礼物盒', bell: '铃铛' });
const DECORATION_COLORS = Object.freeze({ bow: 0xff7a6e, bauble: 0xffd27a, gift: 0x9fe3b4, bell: 0xffe2a6 });

const threadMaterial = new THREE.MeshBasicMaterial({ color: 0xd9b972, transparent: true, opacity: 0.78 });
const swingAxis = new THREE.Vector3(1, 0, 0);
const swingQuaternion = new THREE.Quaternion();

/* ---------- 几何体 ---------- */

function buildSnowflake() {
  const parts = [];
  const spoke = (length, radius) => {
    const geometry = new THREE.CylinderGeometry(radius * 0.75, radius, length, 6, 1);
    geometry.translate(0, length / 2, 0);
    return geometry;
  };
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI;
    parts.push(spoke(0.46, 0.03).rotateZ(-angle));
    for (const side of [-1, 1]) {
      parts.push(spoke(0.2, 0.022).rotateZ(side * 0.95).translate(0, 0.26, 0).rotateZ(-angle));
    }
    parts.push(new THREE.OctahedronGeometry(0.04).translate(0, 0.47, 0).rotateZ(-angle));
  }
  parts.push(new THREE.IcosahedronGeometry(0.07, 1));
  // 圆柱体带索引而多面体不带，统一转成非索引几何体后再合并
  return {
    geometry: mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part))),
    material: new THREE.MeshStandardMaterial({
      color: 0xe6f6ff,
      metalness: 0.35,
      roughness: 0.22,
      emissive: 0x6fb6ff,
      emissiveIntensity: 0.25,
    }),
  };
}

/** 红白斜纹贴图，沿管身方向环绕。 */
function createStripeTexture() {
  const width = 256;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const stripe = ((x / width) * 5 + (y / height) * 2) % 2 < 1;
      const offset = (y * width + x) * 4;
      image.data.set(stripe ? [214, 48, 42, 255] : [255, 246, 236, 255], offset);
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

function buildCandyCane() {
  const hook = 0.17;
  const points = [
    new THREE.Vector3(0, -0.4, 0),
    new THREE.Vector3(0, -0.1, 0),
    new THREE.Vector3(0, 0.14, 0),
  ];
  for (let i = 1; i <= 14; i++) {
    const angle = Math.PI - (i / 14) * Math.PI;
    points.push(new THREE.Vector3(hook + hook * Math.cos(angle), 0.14 + hook * Math.sin(angle), 0));
  }
  points.push(new THREE.Vector3(hook * 2, -0.04, 0));
  const geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 72, 0.075, 12, false);
  geometry.center();
  const stripes = createStripeTexture();
  const material = new THREE.MeshStandardMaterial({
    map: stripes,
    roughness: 0.32,
    metalness: 0.05,
    emissive: 0xffffff,
    emissiveMap: stripes,
    emissiveIntensity: 0.1,
  });
  return { geometry, material };
}

function buildStar() {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? 0.42 : 0.18;
    const angle = (i / 10) * TAU + Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.07,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.028,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geometry.translate(0, 0, -0.035);
  return {
    geometry,
    material: new THREE.MeshStandardMaterial({
      color: 0xf6c968,
      metalness: 0.7,
      roughness: 0.26,
      emissive: 0xb86a12,
      emissiveIntensity: 0.25,
    }),
  };
}

const BUILDERS = { snowflake: buildSnowflake, candy: buildCandyCane, star: buildStar };

/* ---------- 许愿挂饰 ---------- */

export class WishOrnament {
  constructor({ id, kind, y, angle, blessing, glowTexture, reduced }) {
    const definition = ORNAMENT_KINDS[kind];
    this.id = id;
    this.kind = kind;
    this.angle = angle;
    this.label = definition.label;
    this.blessing = blessing;
    this.radius = definition.radius;
    this.reduced = reduced;
    this.phase = Math.random() * TAU;
    this.hovered = false;
    this.hoverValue = 0;
    this.lit = false;
    this.litValue = 0;
    this.pop = 0;
    this.spring = createSpring(46, 2.8);

    // anchor 固定在树面上并朝外，swing 绕悬挂点摆动，body 承载模型
    const point = surfacePoint(y, angle, 0.22);
    this.anchor = new THREE.Group();
    this.anchor.position.set(point.x, point.y, point.z);
    this.anchor.rotation.y = facingAngle(angle);
    this.swing = new THREE.Group();
    this.anchor.add(this.swing);

    const thread = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, definition.reach, 5), threadMaterial);
    thread.position.y = -definition.reach / 2;
    this.swing.add(thread);

    const { geometry, material } = BUILDERS[kind]();
    this.material = material;
    this.body = new THREE.Group();
    this.body.position.y = -definition.reach;
    this.outwardAngle = angle;
    this.body.add(new THREE.Mesh(geometry, material));
    this.swing.add(this.body);

    this.halo = createHaloSprite(glowTexture, definition.halo, definition.radius * 2.6 * (definition.scale ?? 1));
    this.halo.position.y = -definition.reach;
    this.anchor.add(this.halo);
  }

  /** 拾取球心（anchor 局部坐标）。 */
  get center() {
    return this._center || (this._center = new THREE.Vector3(0, -ORNAMENT_KINDS[this.kind].reach, 0));
  }

  /**
   * 让扁平的挂饰稍微转向相机，否则挂在树侧面的雪花会被看成一条细线。
   * 转角限制在朝外方向附近，挂饰看起来仍然是「挂在树上」的。
   */
  faceCamera(cameraLocal, dt) {
    const dx = cameraLocal.x - this.anchor.position.x;
    const dz = cameraLocal.z - this.anchor.position.z;
    const yaw = THREE.MathUtils.clamp(this.outwardAngle - Math.atan2(dz, dx), -1.1, 1.1);
    this.body.rotation.y = damp(this.body.rotation.y, yaw, 6, dt);
  }

  /** 点亮。首次点亮返回 true，再次点击只让挂饰晃一晃。 */
  light() {
    const firstTime = !this.lit;
    this.lit = true;
    this.spring.kick(firstTime ? 9 : 5);
    this.pop = firstTime ? 1 : 0.55;
    return firstTime;
  }

  /** 改掉这句祝福（设置栏里编辑后调用）。 */
  setBlessing(text) {
    if (typeof text === 'string' && text.trim()) this.blessing = text.trim();
  }

  reset() {
    this.lit = false;
  }

  update(dt, time, appear = 1) {
    const definition = ORNAMENT_KINDS[this.kind];
    // 模型与光晕一起按种类缩放（只有星星是 0.75），拾取半径不受影响
    const scale = definition.scale ?? 1;
    this.hoverValue = damp(this.hoverValue, this.hovered ? 1 : 0, 12, dt);
    this.litValue = damp(this.litValue, this.lit ? 1 : 0, 7, dt);
    this.pop *= Math.exp(-dt * 5.5);
    const sway = this.reduced ? 0 : Math.sin(time * 0.8 + this.phase) * 0.035;
    const angle = this.spring.step(dt) + sway;
    this.swing.rotation.set(angle * 0.35 * Math.cos(this.phase), 0, angle);
    this.body.scale.setScalar(appear * 1.4 * scale * (1 + 0.14 * this.hoverValue + 0.22 * this.pop));
    this.material.emissiveIntensity =
      0.25 + 0.85 * this.litValue + 0.4 * this.hoverValue + (this.lit ? 0.08 * Math.sin(time * 2.2 + this.phase) : 0);
    this.halo.material.opacity =
      appear * (0.42 * this.hoverValue + (0.26 + 0.07 * Math.sin(time * 1.7 + this.phase)) * this.litValue);
    this.halo.scale.setScalar(definition.radius * 2.6 * scale * (1 + 0.12 * this.hoverValue));
  }
}

/* ---------- 原版挂饰 ---------- */

export class HangingDecoration {
  constructor(mesh, reduced) {
    this.mesh = mesh;
    this.reduced = reduced;
    this.label = DECORATION_LABELS[mesh.name] || '挂饰';
    this.color = DECORATION_COLORS[mesh.name] || 0xffe9b8;
    this.phase = Math.random() * TAU;
    this.hovered = false;
    this.hoverValue = 0;
    this.dirty = false;
    this.spring = createSpring(52, 3);
    this.center = new THREE.Vector3();
    this._captureBase();
  }

  /** 记录原版给出的基准姿态；若原版重建了挂饰数据，则重新记录。 */
  _captureBase() {
    this.pose = this.mesh.userData.treePose;
    this.baseRotation = this.pose.rotation.clone();
    this.baseSize = this.pose.size;
    this.mesh.geometry.computeBoundingBox();
    const box = this.mesh.geometry.boundingBox;
    const size = box.getSize(new THREE.Vector3());
    box.getCenter(this.center).multiplyScalar(this.baseSize);
    this.radius = Math.max(size.x, size.y, size.z) * this.baseSize * 0.62 + 0.1;
  }

  kick() {
    this.spring.kick(7);
  }

  /** 当前拾取球心（树分组局部坐标）。 */
  worldCenter(target) {
    return target.copy(this.center).applyQuaternion(this.mesh.quaternion).add(this.mesh.position);
  }

  restore() {
    if (!this.dirty) return;
    this.pose.rotation.copy(this.baseRotation);
    this.pose.size = this.baseSize;
    this.spring.angle = 0;
    this.spring.velocity = 0;
    this.dirty = false;
  }

  update(dt, time, active) {
    if (this.mesh.userData.treePose !== this.pose) this._captureBase();
    if (!active) {
      this.restore();
      return;
    }
    this.hoverValue = damp(this.hoverValue, this.hovered ? 1 : 0, 12, dt);
    const sway = this.reduced ? 0 : Math.sin(time * 0.7 + this.phase) * 0.03;
    const angle = this.spring.step(dt) + sway;
    this.pose.rotation.copy(this.baseRotation).multiply(swingQuaternion.setFromAxisAngle(swingAxis, angle));
    this.pose.size = this.baseSize * (1 + 0.13 * this.hoverValue);
    this.dirty = true;
  }
}

/* ---------- 精致贺卡 ---------- */

const CARD_TEXT_FONT = 'Georgia, "Times New Roman", "Songti SC", serif';
const CARD_WIDTH = 0.36;
const CARD_HEIGHT = 0.45;
const CARD_THREAD = 0.5;
const cardThreadMaterial = new THREE.MeshBasicMaterial({ color: 0xb9985f, transparent: true, opacity: 0.55 });

const CARD_VARIANTS = Object.freeze([
  { ink: '#5f1a25', title: 'Merry Christmas', subtitle: 'with love', motif: 'snowflake' },
  { ink: '#14432f', title: 'Happy Holidays', subtitle: '2026', motif: 'tree' },
  { ink: '#5c4418', title: 'Warm Wishes', subtitle: 'for you', motif: 'star' },
]);

/** 六角雪花：六条主枝 + 每条两对小叉。 */
function drawSnowflakeMotif(context, cx, cy, radius, ink) {
  context.save();
  context.strokeStyle = ink;
  context.lineWidth = 3.4;
  context.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * TAU - Math.PI / 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(cx + dx * radius, cy + dy * radius);
    context.stroke();
    for (const side of [-1, 1]) {
      const branch = angle + side * 0.72;
      const bx = cx + dx * radius * 0.62;
      const by = cy + dy * radius * 0.62;
      context.beginPath();
      context.moveTo(bx, by);
      context.lineTo(bx + Math.cos(branch) * radius * 0.28, by + Math.sin(branch) * radius * 0.28);
      context.stroke();
    }
  }
  context.fillStyle = ink;
  context.beginPath();
  context.arc(cx, cy, 2.6, 0, TAU);
  context.fill();
  context.restore();
}

/** 小杉树：三层三角 + 树干。 */
function drawTreeMotif(context, cx, cy, radius, ink) {
  context.save();
  context.strokeStyle = ink;
  context.lineWidth = 1.8;
  context.lineJoin = 'round';
  const layers = [
    { top: cy - radius * 0.58, half: radius * 0.34 },
    { top: cy - radius * 0.1, half: radius * 0.5 },
    { top: cy + radius * 0.36, half: radius * 0.66 },
  ];
  for (const layer of layers) {
    const base = layer.top + radius * 0.52;
    context.beginPath();
    context.moveTo(cx, layer.top);
    context.lineTo(cx - layer.half, base);
    context.lineTo(cx + layer.half, base);
    context.closePath();
    context.stroke();
  }
  context.beginPath();
  context.moveTo(cx, cy + radius * 0.88);
  context.lineTo(cx, cy + radius);
  context.stroke();
  context.restore();
}

/** 五角星：描边，不填充。 */
function drawStarMotif(context, cx, cy, radius, ink) {
  context.save();
  context.strokeStyle = ink;
  context.lineWidth = 2.2;
  context.lineJoin = 'round';
  context.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.42;
    const angle = (i / 10) * TAU - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.closePath();
  context.stroke();
  context.restore();
}

const CARD_MOTIFS = { snowflake: drawSnowflakeMotif, tree: drawTreeMotif, star: drawStarMotif };

/** 一张 512×640 的贺卡正面，返回可直接贴到平面上的贴图。 */
export function createCardTexture(variant = 0) {
  const design = CARD_VARIANTS[((variant % CARD_VARIANTS.length) + CARD_VARIANTS.length) % CARD_VARIANTS.length];
  const width = 512;
  const height = 640;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');

  // 奶油白纸张：竖向渐变，底部略暖
  const paper = context.createLinearGradient(0, 0, 0, height);
  paper.addColorStop(0, '#f7efdb');
  paper.addColorStop(1, '#eadfc2');
  context.fillStyle = paper;
  context.fillRect(0, 0, width, height);

  // 内嵌双线金框，留 26px 边距
  const inset = 26;
  context.strokeStyle = '#a8874f';
  context.lineWidth = 3;
  context.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
  context.strokeStyle = '#c0a06a';
  context.lineWidth = 1.6;
  context.strokeRect(inset + 10, inset + 10, width - (inset + 10) * 2, height - (inset + 10) * 2);

  // 四角小菱形
  const corner = inset + 10;
  const corners = [
    [corner, corner],
    [width - corner, corner],
    [corner, height - corner],
    [width - corner, height - corner],
  ];
  context.fillStyle = '#b89a63';
  for (const [x, y] of corners) {
    context.beginPath();
    context.moveTo(x, y - 5);
    context.lineTo(x + 5, y);
    context.lineTo(x, y + 5);
    context.lineTo(x - 5, y);
    context.closePath();
    context.fill();
  }

  // 上方线描图案
  CARD_MOTIFS[design.motif](context, width / 2, 200, 72, design.ink);

  // 图案与标题之间的一条短金线（中点一颗小菱形），压住留白
  context.strokeStyle = '#cbae72';
  context.lineWidth = 1;
  const ruleY = 312;
  context.beginPath();
  context.moveTo(width / 2 - 62, ruleY);
  context.lineTo(width / 2 - 12, ruleY);
  context.moveTo(width / 2 + 12, ruleY);
  context.lineTo(width / 2 + 62, ruleY);
  context.stroke();
  context.fillStyle = '#b89a63';
  context.beginPath();
  context.moveTo(width / 2, ruleY - 4);
  context.lineTo(width / 2 + 4, ruleY);
  context.lineTo(width / 2, ruleY + 4);
  context.lineTo(width / 2 - 4, ruleY);
  context.closePath();
  context.fill();

  // 中部标题：衬线 + 拉开的字距
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillStyle = design.ink;
  context.font = `40px ${CARD_TEXT_FONT}`;
  try {
    context.letterSpacing = '3px';
  } catch {
    // 浏览器没有 letterSpacing 时忽略，字距会紧一些但排版仍然居中
  }
  context.fillText(design.title, width / 2 - 1.5, 380);

  // 下方副标题（斜体）与一排小圆点
  try {
    context.letterSpacing = '1px';
  } catch {
    // 同上
  }
  context.font = `italic 22px ${CARD_TEXT_FONT}`;
  context.fillStyle = '#6f6046';
  context.fillText(design.subtitle, width / 2, 430);

  context.fillStyle = '#b89a63';
  for (let i = -1; i <= 1; i++) {
    context.beginPath();
    context.arc(width / 2 + i * 18, 506, i === 0 ? 2.8 : 2, 0, TAU);
    context.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const cardBackMaterial = new THREE.MeshBasicMaterial({ color: 0xdccfb4 });
const ribbonMaterial = new THREE.MeshStandardMaterial({
  color: 0xd8b271,
  roughness: 0.35,
  metalness: 0.55,
  emissive: 0x6a4a1c,
  emissiveIntensity: 0.18,
});
const bowLoopGeometry = new THREE.TorusGeometry(0.05, 0.013, 5, 14);
const bowKnotGeometry = new THREE.SphereGeometry(0.022, 10, 8);
const bowTailGeometry = new THREE.BoxGeometry(0.016, 0.085, 0.006);

/** 挂在树上的装饰用贺卡：细金线 + 纸卡 + 丝带结，可悬停、可点击点亮。 */
export class ChristmasCard {
  constructor({ id, y, angle, variant = 0, blessing = '', reduced = false, glowTexture }) {
    // 与 WishOrnament 对齐的一组字段，氛围层靠它们统一做拾取、点亮和统计
    this.id = id;
    this.kind = 'card';
    this.label = '圣诞卡片';
    this.blessing = blessing;
    this.radius = 0.42;
    this.variant = variant;
    this.reduced = reduced;
    this.outwardAngle = angle;
    this.phase = Math.random() * TAU;
    this.spring = createSpring(30, 2.4);
    this.hovered = false;
    this.hoverValue = 0;
    this.lit = false;
    this.litValue = 0;
    this.pop = 0;

    // 与许愿挂饰同一套锚点算法：surfacePoint 是相对树心的坐标，直接作为 anchor.position
    const point = surfacePoint(y, angle, 0.62);
    this.anchor = new THREE.Group();
    this.anchor.position.set(point.x, point.y, point.z);
    this.anchor.rotation.y = facingAngle(angle);
    this.swing = new THREE.Group();
    this.anchor.add(this.swing);

    const thread = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, CARD_THREAD, 5), cardThreadMaterial);
    thread.position.y = -CARD_THREAD / 2;
    this.swing.add(thread);

    // body 的原点就是卡片中心，细线末端正好落在卡片上沿
    this.body = new THREE.Group();
    this.body.position.y = -CARD_THREAD - CARD_HEIGHT / 2;
    this.swing.add(this.body);

    this.texture = createCardTexture(variant);
    // 纸卡用不受光的材质：颜色完全按画布来，不会被场景灯和泛光烧成一片白
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, color: 0xefe6d2 });
    // 正反各一张平面：背面单独旋转，避免 DoubleSide 把文字镜像过来
    const faceGeometry = new THREE.PlaneGeometry(CARD_WIDTH, CARD_HEIGHT);
    const front = new THREE.Mesh(faceGeometry, this.material);
    front.position.z = 0.004;
    const back = new THREE.Mesh(faceGeometry, cardBackMaterial);
    back.position.z = -0.004;
    back.rotation.y = Math.PI;
    // 背后垫一张略大的深色纸影，避免被树上叠加发光的粒子糊成一片
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(CARD_WIDTH * 1.06, CARD_HEIGHT * 1.05),
      new THREE.MeshBasicMaterial({ color: 0x1a1409, transparent: true, opacity: 0.34, depthWrite: false }),
    );
    shadow.position.z = -0.012;
    shadow.rotation.y = Math.PI;
    this.body.add(shadow, front, back);

    // 顶部丝带结：两个小环 + 结心 + 两条短带
    const bow = new THREE.Group();
    bow.position.set(0, CARD_HEIGHT / 2 + 0.014, 0.006);
    for (const side of [-1, 1]) {
      const loop = new THREE.Mesh(bowLoopGeometry, ribbonMaterial);
      loop.position.x = side * 0.038;
      loop.rotation.z = -side * 0.5;
      loop.scale.set(1.2, 0.8, 1);
      const tail = new THREE.Mesh(bowTailGeometry, ribbonMaterial);
      tail.position.set(side * 0.022, -0.055, -0.002);
      tail.rotation.z = -side * 0.4;
      bow.add(loop, tail);
    }
    const knot = new THREE.Mesh(bowKnotGeometry, ribbonMaterial);
    knot.scale.set(1, 0.9, 0.7);
    bow.add(knot);
    // 卡片缩到原来的一半后，丝带也要跟着收，不然会盖住半张卡
    bow.scale.setScalar(0.55);
    this.body.add(bow);

    // 点亮后的柔光：贴在卡片背后，加色混合让纸卡四周透出一圈暖光。
    // glowTexture 由调用方传入，没传就不建，update 里按空值跳过
    this.halo = null;
    if (glowTexture) {
      this.halo = createHaloSprite(glowTexture, 0xffd9a0, 1.1);
      this.halo.position.z = -0.02;
      this.body.add(this.halo);
    }
  }

  /** 拾取球心（anchor 局部坐标）：卡片中心在吊线下方。 */
  get center() {
    return this._center || (this._center = new THREE.Vector3(0, -(CARD_THREAD + CARD_HEIGHT / 2), 0));
  }

  /** 点亮。首次点亮返回 true，再次点击只让卡片晃一晃。 */
  light() {
    const firstTime = !this.lit;
    this.lit = true;
    this.spring.kick(firstTime ? 9 : 5);
    this.pop = firstTime ? 1 : 0.55;
    return firstTime;
  }

  reset() {
    this.lit = false;
  }

  /** 改掉这句祝福（设置栏里编辑后调用）。 */
  setBlessing(text) {
    if (typeof text === 'string' && text.trim()) this.blessing = text.trim();
  }

  update(dt, time, appear = 1, cameraLocal = null) {
    this.hoverValue = damp(this.hoverValue, this.hovered ? 1 : 0, 12, dt);
    this.litValue = damp(this.litValue, this.lit ? 1 : 0, 6, dt);
    this.pop *= Math.exp(-dt * 5.5);
    const breeze = this.reduced ? 0 : Math.sin(time * 0.7 + this.phase) * 0.02;
    const angle = this.spring.step(dt) + breeze;
    this.swing.rotation.set(angle * 0.3 * Math.cos(this.phase), 0, angle);
    // 卡片的基准尺度就是 1；悬停和点亮的回弹只在出现动画之上再放大一点点
    this.swing.scale.setScalar(appear * (1 + 0.1 * this.hoverValue + 0.16 * this.pop));
    if (this.halo) {
      this.halo.material.opacity =
        appear * (0.34 * this.hoverValue + (0.36 + 0.1 * Math.sin(time * 1.9 + this.phase)) * this.litValue);
    }
    if (cameraLocal) {
      // 树会慢慢自转，卡片如果像挂饰那样只朝外，一半时间会侧成一条线；
      // 这里让它始终转向观众，像一张轻轻摇着的纸卡。
      const dx = cameraLocal.x - this.anchor.position.x;
      const dz = cameraLocal.z - this.anchor.position.z;
      const yaw = this.outwardAngle - Math.atan2(dz, dx);
      const wrapped = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      this.body.rotation.y = damp(this.body.rotation.y, wrapped, 5, dt);
    } else {
      this.body.rotation.y = damp(this.body.rotation.y, 0, 4, dt);
    }
  }
}

/* ---------- 布置 ---------- */

/**
 * 在树面上为许愿挂饰挑位置。
 *
 * 每颗挂饰占一个独立的高度层（树会旋转，同一高度的挂饰转到前后相对时会重叠），
 * 角度按黄金角错开，并在若干候选里选离原版挂饰、照片球和已放置挂饰最远的一个。
 * occupied 里的项可以带 radius（三维避让距离）和 screenRadius（正面看时的避让距离）。
 */
export function planOrnamentLayout(occupied, counts, seed = 20261225, range = {}) {
  const random = seededRandom(seed);
  const kinds = Object.keys(counts).filter((kind) => counts[kind] > 0);
  const total = kinds.reduce((sum, kind) => sum + counts[kind], 0);
  // 挂饰本体还从锚点往下垂 0.96-0.98，锚点太高会垂到树脚外，所以最低只到 -1.95
  const lowest = Number.isFinite(range.lowest) ? range.lowest : -1.95;
  const highest = Number.isFinite(range.highest) ? range.highest : 2.6;
  const taken = [];
  const plan = [];
  let slot = 0;
  let round = 0;
  while (plan.length < total) {
    for (const kind of kinds) {
      if (round >= counts[kind] || plan.length >= total) continue;
      const y = total > 1 ? lowest + (slot * (highest - lowest)) / (total - 1) : 0;
      let best = null;
      let bestScore = -Infinity;
      for (let attempt = 0; attempt < 30; attempt++) {
        const angle = slot * 2.39996 + attempt * 0.62 + random() * 0.15;
        const point = surfacePoint(y, angle, 0.22);
        let score = Infinity;
        // 不要贴着树的外沿：竖屏手机上外沿的挂饰容易被屏幕边裁掉
        const beyondEdge = Math.abs(point.x) - treeRadius(y) * 0.7;
        if (beyondEdge > 0) score = -1000 - beyondEdge;
        for (const other of [...occupied, ...taken]) {
          // 同一种挂饰之间再拉开一点，三根拐杖糖才不会挤在一块
          const sameKind = other.kind === kind ? 1.45 : 1;
          const inSpace =
            Math.hypot(point.x - other.x, point.y - other.y, point.z - other.z) - (other.radius || 0.3) * sameKind;
          const onScreen = Math.hypot(point.x - other.x, point.y - other.y) - (other.screenRadius || 0) * sameKind;
          score = Math.min(score, inSpace, onScreen);
        }
        if (score > bestScore) {
          bestScore = score;
          best = { x: point.x, y, z: point.z, angle, radius: 0.6, screenRadius: 1.15, kind };
        }
      }
      taken.push(best);
      plan.push({ kind, y, angle: best.angle });
      slot++;
    }
    round++;
  }
  // 同类挂饰绕树均匀铺开：三片雪花各占 120°，不会再挤在同一侧
  for (const kind of kinds) {
    const group = plan.filter((item) => item.kind === kind);
    if (group.length < 2) continue;
    const step = (Math.PI * 2) / group.length;
    const base = group[0].angle;
    group.forEach((item, index) => {
      item.angle = base + index * step + (index ? 0.08 : 0);
    });
  }
  return plan;
}

/** 从原版树分组里找出自带挂饰和照片球，供交互与避让使用。 */
export function inspectTree(tree) {
  const decorationsGroup =
    tree.children.find(
      (child) =>
        child.isGroup && child.children.length >= 6 && child.children.every((mesh) => mesh.isMesh && mesh.userData.treePose),
    ) || null;
  // 照片球：原版用「一个球体 + 照片贴片 + 金环」的小分组表示，球体是第一个子网格
  const isPhotoSphere = (mesh) => mesh.isMesh && !mesh.isInstancedMesh && mesh.geometry && mesh.geometry.type === 'SphereGeometry';
  const photoGroups = tree.children.filter(
    (child) =>
      child.isGroup &&
      child !== decorationsGroup &&
      child.children.length > 0 &&
      child.children.length <= 4 &&
      isPhotoSphere(child.children[0]),
  );
  return { decorationsGroup, photoGroups };
}
