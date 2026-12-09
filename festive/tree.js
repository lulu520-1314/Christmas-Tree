/**
 * 原版粒子树的几何轮廓。
 *
 * 拾光圣诞把 4800 颗粒子按批次挂在同一个可旋转的「树分组」里，坐标是分组内的局部坐标。
 * 下面的数值由原版粒子的实际分布拟合而来（局部坐标）：树尖约在 y = 3.72，
 * 树底约在 y = -3.3，底部外沿半径约 2.7。氛围层的灯串与挂饰都贴着这个轮廓摆放。
 */

export const TREE = Object.freeze({
  top: 3.72, // 树尖
  bottom: -3.3, // 树底
  slope: 0.388, // 半径随高度收窄的速率
});

/** 某个高度上粒子树的外沿半径。 */
export function treeRadius(y) {
  return TREE.slope * (TREE.top - y);
}

/** 树表面外侧一点的位置与朝向。offset 为向外偏移的距离。 */
export function surfacePoint(y, angle, offset = 0) {
  const r = treeRadius(y) + offset;
  return { x: r * Math.cos(angle), y, z: r * Math.sin(angle) };
}

/** 让局部 +Z 轴指向树外的 Y 轴旋转角（与原版挂饰的朝向算法一致）。 */
export function facingAngle(angle) {
  return Math.PI / 2 - angle;
}

/** 可复现的伪随机数（mulberry32），保证每次打开时挂饰落点一致。 */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 简单的阻尼弹簧，用来做挂饰的摇摆回弹。 */
export function createSpring(stiffness = 42, damping = 2.6) {
  return {
    angle: 0,
    velocity: 0,
    kick(force) {
      this.velocity += force;
    },
    step(dt) {
      const steps = Math.max(1, Math.ceil(dt / 0.008));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        this.velocity += (-stiffness * this.angle - damping * this.velocity) * h;
        this.angle += this.velocity * h;
      }
      if (Math.abs(this.angle) < 1e-4 && Math.abs(this.velocity) < 1e-4) {
        this.angle = 0;
        this.velocity = 0;
      }
      return this.angle;
    },
  };
}

/** 帧率无关的指数平滑。 */
export function damp(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}
