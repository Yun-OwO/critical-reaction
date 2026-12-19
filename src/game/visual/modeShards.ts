import { P } from '../../config/params';

/**
 * 切换氧化/还原时的三角碎片（用户 2026-12-12）。
 *
 * 表现：切态瞬间围着角色「弹出去」5–10 片三角形，切态完成（约 240ms 后）再被
 * 吸回角色，并在靠近时**沉到角色本体之后**（深度低于玩家）——被本体挡住的那一下
 * 读作「碎片被吃进身体里」，而不是「凭空淡出」。
 *
 * 这里只做纯规划（角度/半径/三角形顶点/旋转/深度偏移），Phaser 对象由场景创建：
 * 随机分布可以单测，渲染细节留在 GameScene。
 */
export interface ModeShardPlan {
  /** 起始角度（弧度）：碎片沿这个方向飞出。 */
  readonly angle: number;
  /** 起始半径（px，相对角色）。 */
  readonly startRadius: number;
  /** 飞出后的半径（px，相对角色）。 */
  readonly endRadius: number;
  /** 三角形三个顶点的相对坐标（质心为原点，px）：x1,y1,x2,y2,x3,y3。 */
  readonly points: readonly [number, number, number, number, number, number];
  /** 飞出期间的旋转角（度，可正可负）。 */
  readonly spinDeg: number;
  /** 吸回时的深度偏移（负数 = 沉到角色本体之后）。 */
  readonly depthOffset: number;
}

/** 等分角度 + 抖动，避免看起来像「围成一圈的均匀齿轮」。 */
function evenAngle(index: number, count: number, jitter: number): number {
  const slot = (Math.PI * 2) / count;
  return slot * index + (jitter - 0.5) * slot * 0.55;
}

/** 三角形顶点：绕质心随机偏斜的等边三角形（顶角随机转一下，避免全都一个朝向）。 */
function trianglePoints(
  size: number,
  rotation: number
): readonly [number, number, number, number, number, number] {
  const pts: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const a = rotation + (Math.PI * 2 * i) / 3;
    pts.push(Math.cos(a) * size, Math.sin(a) * size);
  }
  return pts as unknown as readonly [number, number, number, number, number, number];
}

/**
 * 规划一次切态的碎片。
 * @param rng 返回 [0,1) 的随机源（用场景自己的 rng，保证同一 seed 可复现）。
 */
export function planModeShards(rng: () => number): ModeShardPlan[] {
  const cfg = P.fx.modeShards;
  const span = cfg.countMax - cfg.countMin + 1;
  const count = cfg.countMin + Math.floor(rng() * span);
  const out: ModeShardPlan[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = evenAngle(i, count, rng());
    const size = cfg.sizeMin + rng() * (cfg.sizeMax - cfg.sizeMin);
    out.push({
      angle,
      startRadius: cfg.radiusStart,
      endRadius: cfg.radiusEnd * (0.78 + rng() * 0.22),
      points: trianglePoints(size, rng() * Math.PI * 2),
      spinDeg: (rng() < 0.5 ? -1 : 1) * cfg.spinDeg * (0.6 + rng() * 0.4),
      depthOffset: cfg.depthOffset
    });
  }
  return out;
}
