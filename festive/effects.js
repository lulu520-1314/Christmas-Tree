/**
 * 氛围特效：星火迸发、光环扩散、悬停光晕与树后柔光。
 *
 * 星火用一个固定容量的 Points 绘制，位置、速度、出生时间都写在顶点属性里，
 * 运动轨迹完全由着色器按「当前时间 - 出生时间」推算，CPU 只在触发时写入一批粒子。
 */
import * as THREE from 'three';
import { damp } from './tree.js';

const MAX_SPARKS = 1400;

/** 径向渐变贴图：白色中心 → 透明边缘。光晕、光环、柔光共用。 */
export function createGlowTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.22, 'rgba(255,255,255,0.6)');
  gradient.addColorStop(0.55, 'rgba(255,255,255,0.14)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** 一枚始终面向相机的柔光光晕。 */
export function createHaloSprite(texture, color, scale) {
  const material = new THREE.SpriteMaterial({
    map: texture,
    color,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(scale);
  sprite.renderOrder = 5;
  return sprite;
}

export class Sparkles {
  constructor() {
    this.cursor = 0;
    this.start = new Float32Array(MAX_SPARKS * 3);
    this.velocity = new Float32Array(MAX_SPARKS * 3);
    this.birth = new Float32Array(MAX_SPARKS).fill(-100);
    this.life = new Float32Array(MAX_SPARKS).fill(1);
    this.color = new Float32Array(MAX_SPARKS * 3);
    this.size = new Float32Array(MAX_SPARKS);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SPARKS * 3), 3));
    for (const [name, array, itemSize] of [
      ['aStart', this.start, 3],
      ['aVelocity', this.velocity, 3],
      ['aBirth', this.birth, 1],
      ['aLife', this.life, 1],
      ['aColor', this.color, 3],
      ['aSize', this.size, 1],
    ]) {
      geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize).setUsage(THREE.DynamicDrawUsage));
    }

    this.uniforms = { uTime: { value: 0 }, uScale: { value: 600 } };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aStart;
        attribute vec3 aVelocity;
        attribute float aBirth;
        attribute float aLife;
        attribute vec3 aColor;
        attribute float aSize;
        uniform float uTime;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float age = uTime - aBirth;
          float progress = age / aLife;
          vColor = aColor;
          vAlpha = 0.0;
          vec3 positionNow = aStart;
          float sizeNow = 0.0;
          if (progress >= 0.0 && progress < 1.0) {
            // 带空气阻力的抛物线：先冲出，再缓缓下落
            float drag = 2.2;
            float travel = (1.0 - exp(-drag * age)) / drag;
            positionNow = aStart + aVelocity * travel + vec3(0.0, -0.9, 0.0) * age * age * 0.5;
            vAlpha = pow(1.0 - progress, 1.4) * min(age * 18.0, 1.0);
            sizeNow = aSize * (0.55 + 0.45 * (1.0 - progress));
          }
          vec4 viewPosition = modelViewMatrix * vec4(positionNow, 1.0);
          gl_PointSize = clamp(sizeNow * uScale / max(-viewPosition.z, 0.1), 0.0, 72.0);
          gl_Position = projectionMatrix * viewPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 point = gl_PointCoord * 2.0 - 1.0;
          float distanceToCenter = length(point);
          float core = pow(max(1.0 - distanceToCenter, 0.0), 3.0);
          // 四芒星：两条细长的十字光芒
          float rayX = max(0.0, 1.0 - abs(point.x) * 9.0) * max(0.0, 1.0 - abs(point.y));
          float rayY = max(0.0, 1.0 - abs(point.y) * 9.0) * max(0.0, 1.0 - abs(point.x));
          float alpha = (core + (rayX + rayY) * 0.55) * vAlpha;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(vColor * alpha * 1.7, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }

  /** 在 origin（父级局部坐标）迸发一簇星火。 */
  burst(origin, { time, colors, count = 70, speed = 2.6, lift = 0.8 } = {}) {
    const geometry = this.points.geometry;
    const palette = colors.map((hex) => new THREE.Color(hex));
    for (let n = 0; n < count; n++) {
      const index = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_SPARKS;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const power = speed * (0.35 + Math.random() * 0.9);
      const sinPhi = Math.sin(phi);
      this.start.set([origin.x, origin.y, origin.z], index * 3);
      this.velocity.set(
        [Math.cos(theta) * sinPhi * power, Math.cos(phi) * power + lift, Math.sin(theta) * sinPhi * power],
        index * 3,
      );
      this.birth[index] = time;
      this.life[index] = 0.7 + Math.random() * 0.7;
      const color = palette[n % palette.length];
      this.color.set([color.r, color.g, color.b], index * 3);
      this.size[index] = 0.1 + Math.random() * 0.14;
    }
    for (const name of ['aStart', 'aVelocity', 'aBirth', 'aLife', 'aColor', 'aSize']) {
      geometry.getAttribute(name).needsUpdate = true;
    }
  }

  update(time, renderer, camera) {
    this.uniforms.uTime.value = time;
    // 把世界尺寸换算成像素：画面高度 / (2 * tan(视场角 / 2))
    const height = renderer.domElement.height;
    this.uniforms.uScale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  }
}

/** 点击时向外扩散的一圈光环。 */
export class RingWaves {
  constructor(texture) {
    this.items = [];
    const geometry = new THREE.RingGeometry(0.84, 1, 56);
    for (let i = 0; i < 4; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffe9b8,
        map: texture,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.items.push({ mesh, material, age: 0, life: 0.8, scale: 1.6 });
    }
    this.group = new THREE.Group();
    this.group.name = 'festive-ring-waves';
    for (const item of this.items) this.group.add(item.mesh);
    this._inverse = new THREE.Quaternion();
  }

  spawn(position, color, { scale = 1.6, life = 0.8 } = {}) {
    const item = this.items.find((candidate) => !candidate.mesh.visible) || this.items[0];
    item.mesh.position.copy(position);
    item.material.color.set(color);
    item.age = 0;
    item.life = life;
    item.scale = scale;
    item.mesh.visible = true;
  }

  update(dt, parent, camera) {
    this._inverse.copy(parent.quaternion).invert();
    for (const item of this.items) {
      if (!item.mesh.visible) continue;
      item.age += dt;
      const progress = item.age / item.life;
      if (progress >= 1) {
        item.mesh.visible = false;
        continue;
      }
      const eased = 1 - Math.pow(1 - progress, 3);
      item.mesh.scale.setScalar(0.25 + eased * item.scale);
      item.material.opacity = (1 - progress) * (1 - progress) * 0.9;
      // 始终正对相机
      item.mesh.quaternion.copy(this._inverse).multiply(camera.quaternion);
    }
  }
}

/** 树后的一团柔光，缓慢呼吸，让树从背景里「浮」出来。 */
export class Aura {
  constructor(texture) {
    this.material = new THREE.SpriteMaterial({
      map: texture,
      color: 0xd8b36a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.sprite = new THREE.Sprite(this.material);
    this.sprite.scale.set(11, 10, 1);
    this.sprite.position.set(0, 1.0, -1.4);
    this.value = 0;
  }

  update(dt, time, visible) {
    this.value = damp(this.value, visible ? 1 : 0, 2.5, dt);
    this.material.opacity = this.value * (0.055 + 0.02 * Math.sin(time * 0.7));
    this.sprite.visible = this.value > 0.01;
  }
}
