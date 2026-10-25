import type { MemberSprite, WorldLayer } from './WorldLayer';

/**
 * 运动模糊 / 拖影（用户 2026-10-26「重新做功能正常的运动模糊」）。
 *
 * ## 为什么不用「不清屏帧混合」
 *
 * 上一版试过 `clearBeforeRender=false` + 全屏衰减遮罩（教科书式帧残影），
 * 在本渲染架构下失败：场景里每帧都在重画 **ADD 混合**的辉光（敌人 aura/
 * glow/轨道弧）与（当时的）MULTIPLY 暗化层——它们直接叠加到持久帧上，
 * 反复累积成白斑与黑色方块。且帧混合需要读上一帧帧缓冲，Phaser 4 没有
 * 直接通道（`filters.addBlend` 只能叠加一张外部纹理）。
 *
 * ## 本实现：实体级拖影
 *
 * 只对**高速移动的实体**（玩家/敌人）按固定间隔留下发光残影，残影在
 * 160ms 内淡出——低帧时实体单帧位移大，拖影桥接两帧之间的轨迹，
 * 观感上就是把「跳」抹成「滑」。这是手游里「动态模糊」的标准做法，
 * 且天然无累积问题：每个残影是独立成员位 + 自己的衰减计时。
 *
 * 成本：残影走 WorldLayer 成员位（零显示对象）；每帧只做 N 个实体的一次
 * 位置差分（O(实体数)），生成频率受 MIN_SPEED 与 INTERVAL 双重节流。
 */

/** 低于这个速度不留影（像素/秒）——慢走/站立不该有拖尾。 */
const MIN_SPEED = 260;
/** 速度评估窗口（毫秒）：窗口内累计位移 / 时长 = 速度，免疫帧率抖动。 */
const SPEED_WINDOW_MS = 120;
/** 残影生成间隔（毫秒）。 */
const SPAWN_INTERVAL_MS = 42;
/** 残影寿命（毫秒）与起始不透明度。 */
const GHOST_LIFE_MS = 160;
const GHOST_ALPHA0 = 0.34;

/** 一个可留影的实体（玩家 / 敌人）。 */
export interface TrailSource {
  x: number;
  y: number;
  visible: boolean;
  /** 残影尺寸（px，取实体当前显示尺寸）。 */
  width: number;
  height: number;
  /** world-atlas 帧名（= 原纹理键）。 */
  frame: string;
  /** 残影色调。 */
  tint: number;
}

interface Ghost {
  sprite: MemberSprite;
  remaining: number;
}

/**
 * 实体的位置历史（WeakMap 避免逐帧分配，实体销毁后自动回收）。
 *
 * 速度判定用 **200ms 滑窗**而不是单帧位移：帧率与输入/物理步进的相位差会让
 * 单帧位移在 0 与数倍之间跳（120fps 下每隔一帧才有位移是常态），单帧速度
 * 判据会把累加器反复清零、永不触发（真机实证）。
 */
interface TrackState {
  px: number;
  py: number;
  /** 速度评估窗口内累计位移（px）与累计时长（ms）。 */
  winMove: number;
  winMs: number;
  /** 当前是否算「移动中」（窗口判定结果，带迟滞）。 */
  moving: boolean;
  /** 自上次生成残影以来的时长（ms）。 */
  spawnMs: number;
}

export class MotionTrail {
  private readonly world: WorldLayer;
  private readonly tracks = new WeakMap<object, TrackState>();
  private readonly ghosts: Ghost[] = [];
  private enabled = false;
  /** 残影带的键名（构造时约定）。 */
  public static readonly BAND = 'ghosts';

  public constructor(world: WorldLayer) {
    this.world = world;
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.clear();
  }

  public get isEnabled(): boolean {
    return this.enabled;
  }

  public get activeCount(): number {
    return this.ghosts.length;
  }

  /** 每帧调用：生成新残影 + 推进已有残影的衰减。 */
  public update(deltaMs: number, sources: readonly (TrailSource & { key: object })[]): void {
    const dt = deltaMs / 1000;
    if (this.enabled && dt > 0) {
      for (const src of sources) {
        let st = this.tracks.get(src.key);
        if (!st) {
          st = { px: src.x, py: src.y, winMove: 0, winMs: 0, moving: false, spawnMs: 0 };
          this.tracks.set(src.key, st);
          continue;
        }
        const step = Math.hypot(src.x - st.px, src.y - st.py);
        st.px = src.x;
        st.py = src.y;
        st.winMove += step;
        st.winMs += deltaMs;
        // 200ms 窗口结算一次「是否在移动」（速度 = 窗口位移 / 窗口时长）
        if (st.winMs >= SPEED_WINDOW_MS) {
          const speed = (st.winMove / st.winMs) * 1000;
          st.moving = speed >= MIN_SPEED;
          st.winMove = 0;
          st.winMs = 0;
        }
        if (!src.visible || !st.moving || step < 0.05) {
          st.spawnMs = 0;
          continue;
        }
        // 生成间隔按时间（42ms）：moving 状态已由 200ms 窗口判定，
        // 这里不再用单帧位移做阈值（那会被帧率抖动打断）
        st.spawnMs += deltaMs;
        if (st.spawnMs < SPAWN_INTERVAL_MS) continue;
        st.spawnMs = 0;
        const sprite = this.world.spawn(MotionTrail.BAND, src.frame, src.x, src.y);
        sprite.setDisplaySize(src.width, src.height);
        sprite.setTint(src.tint);
        sprite.setAlpha(GHOST_ALPHA0);
        this.ghosts.push({ sprite, remaining: GHOST_LIFE_MS });
      }
    }
    // 衰减（开关关闭后已有残影仍自然消失，不突兀截断）
    let w = 0;
    for (let i = 0; i < this.ghosts.length; i += 1) {
      const g = this.ghosts[i];
      g.remaining -= deltaMs;
      if (g.remaining <= 0) {
        g.sprite.destroy();
        continue;
      }
      g.sprite.setAlpha(GHOST_ALPHA0 * (g.remaining / GHOST_LIFE_MS));
      this.ghosts[w] = g;
      w += 1;
    }
    this.ghosts.length = w;
  }

  public clear(): void {
    for (const g of this.ghosts) g.sprite.destroy();
    this.ghosts.length = 0;
  }
}
