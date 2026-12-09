/**
 * 彩灯串（灯光与灯色）。
 *
 * 三条沿树身螺旋缠绕的灯线，每条上等距挂着灯泡。灯泡与光晕都用 InstancedMesh 绘制，
 * 闪烁完全在着色器里按时间计算，CPU 每帧只更新几个 uniform，手机上也能稳定流畅。
 * 光晕使用叠加混合，亮度超过原版泛光阈值后会自然晕开，和原版星芒融为一体。
 *
 * 「灯色」按钮切换的是灯泡配色（暖金 / 红白 / 冰蓝 / 玫瑰金），颜色差别一眼就能看出来；
 * 「点亮」按钮走 startLightShow()：先整树压暗，再由树根往上依次亮起。
 */
import * as THREE from 'three';
import { LIGHT_PALETTES } from './config.js';
import { TREE, damp, treeRadius } from './tree.js';

const TAU = Math.PI * 2;
const STRANDS = 3;
const BULBS_PER_STRAND = 40;
const TURNS = 5.5;
const PALETTE_FADE = 0.55; // 换色过渡时长（秒）

/** 基础闪烁：整体呼吸 + 沿灯线向上推的波 + 随机细碎闪光。 */
const TWINKLE_GLSL = /* glsl */ `
uniform float uTime;
uniform float uReveal;

float bulbLevel(vec4 seed) {
  float breathe = 0.5 + 0.5 * sin(uTime * 0.85 + seed.y * 0.7);
  float wave = 0.5 + 0.5 * sin(seed.x * 7.0 - uTime * 1.2);
  float spark = pow(max(0.0, sin(uTime * (0.7 + seed.z * 1.6) + seed.z * 37.0 + seed.y * 9.0)), 16.0);
  return 0.14 + 0.5 * breathe + 0.42 * pow(wave, 2.0) + 0.55 * spark;
}

/* 扫亮遮罩：uReveal 为 0 时不启用；大于 0 时由树根往上依次点亮 */
float revealMask(float y) {
  if (uReveal <= 0.0001) return 1.0;
  return 1.0 - smoothstep(uReveal - 0.1, uReveal + 0.03, y);
}

/* 扫亮边缘的亮边 */
float revealRim(float y) {
  if (uReveal <= 0.0001) return 0.0;
  return exp(-pow((y - uReveal) * 10.0, 2.0)) * (1.0 - uReveal * 0.6);
}
`;

/** 一条灯线在树面上的螺旋轨迹。 */
function strandCurve(strandIndex) {
  const points = [];
  const samples = 360;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const y = TREE.bottom + 0.12 + (TREE.top - 0.45 - TREE.bottom - 0.12) * t;
    const angle = t * TURNS * TAU + (strandIndex * TAU) / STRANDS;
    const radius = treeRadius(y) * 1.02 + 0.07 + 0.04 * Math.sin(t * 31 + strandIndex);
    points.push(new THREE.Vector3(radius * Math.cos(angle), y, radius * Math.sin(angle)));
  }
  return points;
}

/** 按弧长等距重采样，让灯泡间距均匀。 */
function resample(points, count) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + points[i].distanceTo(points[i - 1]));
  const total = lengths[lengths.length - 1];
  const out = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const target = (i / (count - 1)) * total;
    while (cursor < lengths.length - 2 && lengths[cursor + 1] < target) cursor++;
    const segment = lengths[cursor + 1] - lengths[cursor] || 1;
    out.push(points[cursor].clone().lerp(points[cursor + 1], (target - lengths[cursor]) / segment));
  }
  return out;
}

export class FairyLights {
  constructor({ palette = 'warm', density = 1 } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'festive-lights';
    this.uniforms = {
      uTime: { value: 0 },
      uMaster: { value: 0 },
      uBoost: { value: 1 },
      uHaloSize: { value: 0.33 },
      uReveal: { value: 0 },
      uYTop: { value: TREE.top },
      uYBottom: { value: TREE.bottom },
    };
    this.master = 0;
    this.enabled = true; // 页面上的「灯光」开关
    this.boost = 0;
    this.steady = 0; // 点亮过一次之后常驻的亮度加成
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.wires = [];
    this.slots = [];
    this.paletteIndex = Math.max(0, LIGHT_PALETTES.findIndex((item) => item.id === palette));
    this.paletteMix = 1;
    this.paletteSnapshot = null;
    this.show = { active: false, start: 0, dark: 0.35, sweep: 2.3 };
    this._build(LIGHT_PALETTES[this.paletteIndex].colors, density);
  }

  _build(palette, density) {
    const perStrand = Math.max(12, Math.round(BULBS_PER_STRAND * density));
    const count = perStrand * STRANDS;
    const seeds = new Float32Array(count * 4);
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color();
    const dummy = new THREE.Object3D();
    this.colors = colors;
    this.slots = new Array(count);

    this.bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), this._bulbMaterial(), count);
    this.halos = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this._haloMaterial(), count);
    for (const mesh of [this.bulbs, this.halos]) {
      mesh.frustumCulled = false;
      mesh.geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
      mesh.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
      this.group.add(mesh);
    }

    let index = 0;
    for (let strand = 0; strand < STRANDS; strand++) {
      const curve = strandCurve(strand);

      // 灯线
      const wire = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curve), 300, 0.011, 4, false),
        new THREE.MeshBasicMaterial({ color: 0x9a7f4c, transparent: true, opacity: 0.5, depthWrite: false }),
      );
      wire.name = 'festive-wire';
      this.wires.push(wire);
      this.group.add(wire);

      // 灯泡：等距排布，大小与颜色做一点有规律的变化
      const bulbs = resample(curve, perStrand);
      for (let i = 0; i < bulbs.length; i++) {
        const size = 0.054 + 0.018 * ((i * 7 + strand * 3) % 5) / 4;
        seeds.set([i / (bulbs.length - 1), strand, ((i * 13 + strand * 5) % 17) / 17, 0], index * 4);
        const slot = (i + strand) % palette.length;
        this.slots[index] = slot;
        color.set(palette[slot]);
        colors.set([color.r, color.g, color.b], index * 3);

        dummy.position.copy(bulbs[i]);
        dummy.scale.set(size, size * 1.15, size);
        dummy.updateMatrix();
        this.bulbs.setMatrixAt(index, dummy.matrix);

        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        this.halos.setMatrixAt(index, dummy.matrix);
        index++;
      }
    }
    this.bulbs.instanceMatrix.needsUpdate = true;
    this.halos.instanceMatrix.needsUpdate = true;
  }

  _bulbMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        attribute vec3 aColor;
        uniform float uYTop;
        uniform float uYBottom;
        varying vec4 vSeed;
        varying vec3 vColor;
        varying vec3 vNormalView;
        varying vec3 vViewDirection;
        varying float vMask;
        varying float vRim;
        ${TWINKLE_GLSL}
        void main() {
          vSeed = aSeed;
          vColor = aColor;
          float height = clamp((instanceMatrix[3].y - uYBottom) / max(uYTop - uYBottom, 0.001), 0.0, 1.0);
          vMask = revealMask(height);
          vRim = revealRim(height);
          vec4 viewPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          vNormalView = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal);
          vViewDirection = normalize(-viewPosition.xyz);
          gl_Position = projectionMatrix * viewPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uMaster;
        uniform float uBoost;
        varying vec4 vSeed;
        varying vec3 vColor;
        varying vec3 vNormalView;
        varying vec3 vViewDirection;
        varying float vMask;
        varying float vRim;
        ${TWINKLE_GLSL}
        void main() {
          float level = clamp(bulbLevel(vSeed) * uBoost * vMask, 0.0, 1.9);
          float facing = 0.45 + 0.55 * max(dot(normalize(vNormalView), normalize(vViewDirection)), 0.0);
          vec3 glass = vColor * 0.26 + vec3(0.04);
          vec3 glow = vColor * level * (0.65 + 1.35 * level) * facing;
          // 扫亮时，边缘那一道灯更亮，像光从树根涌上来
          vec3 rim = vColor * (vRim * 1.7 + vRim * vRim * 1.3);
          gl_FragColor = vec4((glass + glow + rim) * uMaster, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
  }

  _haloMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        attribute vec3 aColor;
        uniform float uHaloSize;
        uniform float uYTop;
        uniform float uYBottom;
        varying vec3 vColor;
        varying float vLevel;
        varying vec2 vUv;
        varying float vMask;
        varying float vRim;
        ${TWINKLE_GLSL}
        void main() {
          float height = clamp((instanceMatrix[3].y - uYBottom) / max(uYTop - uYBottom, 0.001), 0.0, 1.0);
          vMask = revealMask(height);
          vRim = revealRim(height);
          vLevel = bulbLevel(aSeed);
          vColor = aColor;
          vUv = uv;
          vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          center.xy += position.xy * uHaloSize * (0.6 + 0.7 * (vLevel * vMask));
          gl_Position = projectionMatrix * center;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uMaster;
        uniform float uBoost;
        varying vec3 vColor;
        varying float vLevel;
        varying vec2 vUv;
        varying float vMask;
        varying float vRim;
        ${TWINKLE_GLSL}
        void main() {
          vec2 point = vUv * 2.0 - 1.0;
          float distanceToCenter = length(point);
          float falloff = pow(max(1.0 - distanceToCenter, 0.0), 2.6);
          float level = clamp(vLevel * uBoost * vMask, 0.0, 1.9);
          vec3 glow = vColor * falloff * (0.16 + 0.62 * level) * uMaster;
          glow += vColor * falloff * vRim * 1.2 * uMaster;
          gl_FragColor = vec4(glow, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
  }

  /** 切换灯泡配色：传 LIGHT_PALETTES 的 id 或下标，颜色会在 0.55 秒内过渡过去。 */
  setPalette(value) {
    const index = typeof value === 'number' ? value : LIGHT_PALETTES.findIndex((item) => item.id === value);
    if (index < 0 || index >= LIGHT_PALETTES.length) return this.paletteIndex;
    if (index === this.paletteIndex && this.paletteMix >= 1) return this.paletteIndex;
    this.paletteSnapshot = this.colors.slice();
    this.paletteIndex = index;
    this.paletteMix = 0;
    return this.paletteIndex;
  }

  /** 下一个配色（面板上的「灯色」按钮）。 */
  nextPalette() {
    this.setPalette((this.paletteIndex + 1) % LIGHT_PALETTES.length);
    return this.paletteIndex;
  }

  /** 让整棵树的灯短暂增亮（点亮全部挂饰时使用）。 */
  flare() {
    this.boost = 1;
  }

  /**
   * 点亮整棵树：先熄灯，再由树根往上逐渐变亮。
   * 扫亮交给着色器里的 uReveal，CPU 只推进进度。
   */
  startLightShow() {
    this.show.active = true;
    this.show.start = performance.now();
    this.master = 0;
    this.uniforms.uMaster.value = 0;
    this.uniforms.uReveal.value = 0;
  }

  /** 扫亮是否正在进行（氛围层据此安排星火）。 */
  get showing() {
    return this.show.active;
  }

  _stepPalette(dt) {
    if (this.paletteMix >= 1) return;
    this.paletteMix = Math.min(1, this.paletteMix + dt / PALETTE_FADE);
    const t = this.paletteMix;
    const ease = t * t * (3 - 2 * t);
    const target = LIGHT_PALETTES[this.paletteIndex].colors;
    const from = this.paletteSnapshot || this.colors;
    const color = new THREE.Color();
    for (let i = 0; i < this.slots.length; i++) {
      color.set(target[this.slots[i]]);
      const offset = i * 3;
      this.colors[offset] = from[offset] + (color.r - from[offset]) * ease;
      this.colors[offset + 1] = from[offset + 1] + (color.g - from[offset + 1]) * ease;
      this.colors[offset + 2] = from[offset + 2] + (color.b - from[offset + 2]) * ease;
    }
    for (const mesh of [this.bulbs, this.halos]) {
      const attribute = mesh.geometry.getAttribute('aColor');
      if (attribute) attribute.needsUpdate = true;
    }
  }

  update(dt, time, visible) {
    const uniforms = this.uniforms;
    if (this.show.active) {
      // 点亮整棵树：先熄灯，再由下而上扫亮（用真实时间，低帧率也不会拖成慢动作）
      const elapsed = (performance.now() - this.show.start) / 1000;
      if (elapsed < this.show.dark) {
        this.master = 0;
        uniforms.uReveal.value = 0;
      } else {
        const progress = Math.min(1, (elapsed - this.show.dark) / this.show.sweep);
        uniforms.uReveal.value = Math.max(0.0001, progress);
        this.master = Math.min(1, (elapsed - this.show.dark) / 0.28);
        if (progress >= 1) {
          this.show.active = false;
          uniforms.uReveal.value = 0;
          this.boost = 1.2;
          this.steady = 0.38;
        }
      }
    } else {
      this.master = damp(this.master, visible && this.enabled ? 1 : 0, 3, dt);
    }
    this.group.visible = this.master > 0.01 || this.show.active;
    if (!this.group.visible) return;
    uniforms.uTime.value = time;
    uniforms.uMaster.value = this.master;
    for (const wire of this.wires) wire.material.opacity = 0.5 * this.master;
    this.boost = damp(this.boost, this.steady, 2.2, dt);
    uniforms.uBoost.value = 1 + this.steady + this.boost * 1.6;
    this._stepPalette(dt);
  }
}
