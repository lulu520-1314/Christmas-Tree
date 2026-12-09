/**
 * 与原版程序的桥接。
 *
 * 原版把粒子场景、相机与后期合成都封装在打包文件里，没有对外暴露接口。
 * 氛围层不改动打包文件，而是复用它加载的同一份 Three.js 模块：
 * 1. 给 EffectComposer.prototype.render 装一层「每帧回调」，在原版绘制之前拿到合成器；
 * 2. 从合成器里取出渲染器、场景与相机，并在场景中定位原版的树分组。
 * 这样氛围层的动画与原版严格同帧，旋转、缩放、暂停自转都能自然对齐。
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';

/** 安装每帧回调。composerReady(composer, deltaTime) 会在每次合成前被调用。 */
export function installFrameHook(onFrame) {
  const original = EffectComposer.prototype.render;
  EffectComposer.prototype.render = function hookedRender(deltaTime) {
    onFrame(this);
    return original.call(this, deltaTime);
  };
  return () => {
    if (EffectComposer.prototype.render === hookedRender) EffectComposer.prototype.render = original;
  };
}

/** 在场景里找到原版的树分组：粒子以大量 InstancedMesh 批次挂在它下面。 */
export function findTreeGroup(scene) {
  for (const child of scene.children) {
    if (child.isGroup && child.children.some((item) => item.isInstancedMesh && item.count > 200)) return child;
  }
  return null;
}

/** 从合成器解析出氛围层需要的宿主对象；结构不符时返回 null，氛围层静默退出。 */
export function resolveHost(composer) {
  const pass = composer.passes.find((item) => item && item.scene && item.camera);
  if (!pass || !composer.renderer) return null;
  const tree = findTreeGroup(pass.scene);
  if (!tree) return null;
  return { renderer: composer.renderer, scene: pass.scene, camera: pass.camera, tree };
}

/** 树尖星星的位置（树分组局部坐标）：取所有粒子中最高的一簇的中心。 */
export function findStar(tree) {
  const matrix = new THREE.Matrix4();
  const dummyPosition = new THREE.Vector3();
  const dummyRotation = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();
  const point = new THREE.Vector3();
  let top = -Infinity;
  const samples = [];
  for (const item of tree.children) {
    if (!item.isInstancedMesh) continue;
    for (let i = 0; i < item.count; i++) {
      item.getMatrixAt(i, matrix);
      matrix.decompose(dummyPosition, dummyRotation, dummyScale);
      point.copy(dummyPosition);
      samples.push(point.x, point.y, point.z);
      if (point.y > top) top = point.y;
    }
  }
  let sx = 0;
  let sz = 0;
  let n = 0;
  for (let i = 0; i < samples.length; i += 3) {
    if (samples[i + 1] > top - 0.7) {
      sx += samples[i];
      sz += samples[i + 2];
      n++;
    }
  }
  return n ? new THREE.Vector3(sx / n, top - 0.3, sz / n) : new THREE.Vector3(0, TREE_TOP_FALLBACK, 0);
}

const TREE_TOP_FALLBACK = 4.6;
