/**
 * 击杀残渣池（搜打撤的「搜」视觉记忆锚点）。
 *
 * 背景：`killEnemy()` 已经给了音效/haptic/定格/屏震/缩小 tween/酸池/电子掉落，
 * 但敌人消失后地面什么都不留——打完一片空白，玩家无法从场景读出「这里刚发生过战斗」。
 * 这里给每次击杀留一块短暂的焦痕 + 几颗暗色碎屑，作为**可回看的战斗痕迹**。
 *
 * 结构照抄 `acidPools`（数组 + filter 回收 + 集中 clear），但把可测的决策全部
 * 抽成不依赖 Phaser 的纯函数/容器：
 *   - `planResidue()`   ：随机参数（数量/色/半径/寿命）
 *   - `ResidueBuffer`   ：TTL 递减 + FIFO 硬上限（渲染层只做哑执行）
 * 这样 node 测试能真正执行到上限/TTL 逻辑，而不是在测试里把公式重算一遍。
 *
 * 渲染不直接持有 `Phaser.Scene`，而是走 `ResidueViewHost` 接缝（2026-10-25
 * 渲染重构 M1）：残渣的圆盘由 GameScene 注入的 WorldLayer 成员位实现
 * （见 `fx/WorldLayer.ts`），测试注入记录型假盘。DeathResidue 自己只管
 * 决策（形状/寿命/回收），不知道也不关心圆盘是谁画的。
 *
 * 深度纪律：地面贴花层（`depth <= 13`）。实体 >= 100，
 * 残渣一旦跑到 96 以上就会挡住实体，必须锁死在地面。
 */

/** 一次残渣圆盘（原 `scene.add.circle(...).setDepth(d)` 的替身）。 */
import { P } from '../../config/params';

export interface ResidueView {
  x: number;
  y: number;
  setAlpha(alpha: number): unknown;
  destroy(): void;
}

/** DeathResidue 的渲染接缝：圆盘在哪画（真实实现 = WorldLayer 地面带）。 */
export interface ResidueViewHost {
  createDisc(x: number, y: number, radius: number, tint: number, alpha: number, depth: number): ResidueView;
}

export interface ResidueRng {
  float(): number;
}

export interface ResiduePlan {
  debrisCount: number;
  debrisTint: number;
  scorchRadius: number;
  /** 焦痕寿命（ms）。焦痕是残渣里活得最久的那一块，碎屑按比例更早消失。 */
  ttlMs: number;
}

/** 单次击杀撒的碎屑数量区间（含端点）。 */
const DEBRIS_MIN = P.fx.debrisMin;
const DEBRIS_MAX = P.fx.debrisMax;
/** 焦痕寿命区间（ms）：3–5 s，肉眼能看见、又不会跨房间残留。 */
const SCORCH_TTL_MIN_MS = P.fx.scorchTtlMinMs;
const SCORCH_TTL_MAX_MS = P.fx.scorchTtlMaxMs;
/** 碎屑寿命占焦痕寿命的比例：碎屑落地即止，焦痕继续留一会儿。 */
const DEBRIS_LIFE_RATIO = P.fx.debrisLifeRatio;
const DEBRIS_LIFE_MAX_MS = P.fx.debrisLifeMaxMs;
/** 残渣节点硬上限（碎屑 + 焦痕合计）。连杀时回收最旧的，绝不无限增长。 */
export const RESIDUE_MAX_ACTIVE = P.fx.residueMaxActive;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * 压暗一个 0xRRGGBB：保留色相、压低亮度。
 *
 * 碎屑必须是「暗色」的：纯白/纯亮色在暗底场景里会读成第二层特效，
 * 与命中火花抢注意力；这里乘系数保证它读起来是「地上的一撮灰」。
 */
export function darkenTint(tint: number, amount = 0.4): number {
  const k = clamp01(amount);
  const r = Math.round(((tint >> 16) & 0xff) * k);
  const g = Math.round(((tint >> 8) & 0xff) * k);
  const b = Math.round((tint & 0xff) * k);
  return (r << 16) | (g << 8) | b;
}

/** 由表现随机源决定一次击杀的残渣形态（纯函数，无 Phaser 依赖）。 */
export function planResidue(rng: ResidueRng, tint: number, scale = 1): ResiduePlan {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  // 每项各取一次 float：调用顺序固定，表现随机可复现（同种子同形态）
  const countRoll = clamp01(rng.float());
  const tintRoll = clamp01(rng.float());
  const radiusRoll = clamp01(rng.float());
  const ttlRoll = clamp01(rng.float());
  return {
    debrisCount: DEBRIS_MIN + Math.floor(countRoll * (DEBRIS_MAX - DEBRIS_MIN + 1)),
    debrisTint: darkenTint(tint, 0.30 + tintRoll * 0.18),
    scorchRadius: Math.round((9 + radiusRoll * 5) * s),
    ttlMs: Math.round(SCORCH_TTL_MIN_MS + ttlRoll * (SCORCH_TTL_MAX_MS - SCORCH_TTL_MIN_MS))
  };
}

/** 任何带寿命的残渣节点都满足这个形状（渲染与纯逻辑的接缝）。 */
export interface ResidueLifetime {
  ttlMs: number;
  remainingMs: number;
}

/**
 * 残渣槽位容器：只负责「寿命递减 + 超上限按 FIFO 回收」两条规则。
 *
 * 不含任何渲染调用；被回收/过期的节点由调用方负责销毁，这样销毁时机
 * 与 FIFO 决策在测试里都能直接断言。
 */
export class ResidueBuffer<T extends ResidueLifetime> {
  private readonly items: T[] = [];
  private readonly limit: number;

  public constructor(limit: number = RESIDUE_MAX_ACTIVE) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  public get count(): number {
    return this.items.length;
  }

  /** 只读快照（测试/调试用；不要在外部 push）。 */
  public snapshot(): readonly T[] {
    return this.items;
  }

  /** 入池。返回因超上限而被挤出的最旧节点（调用方负责销毁它们）。 */
  public push(item: T): T[] {
    this.items.push(item);
    const evicted: T[] = [];
    while (this.items.length > this.limit) {
      const oldest = this.items.shift();
      if (oldest) evicted.push(oldest);
    }
    return evicted;
  }

  /** 推进一帧：返回本帧到期的节点（已从池里移除）。 */
  public tick(deltaMs: number): T[] {
    const d = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    if (d === 0) return [];
    const expired: T[] = [];
    const keep: T[] = [];
    for (const item of this.items) {
      item.remainingMs -= d;
      if (item.remainingMs <= 0) expired.push(item);
      else keep.push(item);
    }
    this.items.length = 0;
    for (const item of keep) this.items.push(item);
    return expired;
  }

  /** 清空并返回全部节点（调用方负责销毁）。 */
  public clear(): T[] {
    const all = this.items.slice();
    this.items.length = 0;
    return all;
  }
}

interface ResidueNode extends ResidueLifetime {
  view: ResidueView;
  kind: 'debris' | 'scorch';
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  baseAlpha: number;
}

/** 碎屑低于这个寿命比例后开始淡出（先静下来，再慢慢消失）。 */
const DEBRIS_FADE_RATIO = P.fx.debrisFadeRatio;
/** 焦痕全程缓慢淡出（3–5 s 线性收尾，像被地面吸走）。 */
const SCORCH_FADE_RATIO = P.fx.scorchFadeRatio;

/**
 * 击杀残渣表现层：一个常驻池，不逐次新建管理器。
 * 只做哑执行——所有形状/寿命决策来自 `planResidue()` 与 `ResidueBuffer`。
 */
export class DeathResidue {
  private readonly host: ResidueViewHost;
  private readonly rng: ResidueRng;
  /** 地面贴花深度（实体 >=100，这里必须留在地面层）。 */
  private readonly depth: number;
  private readonly buffer = new ResidueBuffer<ResidueNode>(RESIDUE_MAX_ACTIVE);

  public constructor(host: ResidueViewHost, rng: ResidueRng, depth = 12) {
    this.host = host;
    this.rng = rng;
    // 夹在贴花层内：即使调用方传了更大的值也不许越过实体层
    this.depth = Math.min(13, Math.max(0, Math.floor(depth)));
  }

  public get activeCount(): number {
    return this.buffer.count;
  }

  /** 敌人死亡时调用：(x,y) 处撒 3-5 颗暗色碎屑 + 1 块焦痕，全部带 TTL。 */
  public spawn(x: number, y: number, tint: number, scale = 1): void {
    const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const plan = planResidue(this.rng, tint, s);
    const debrisLife = Math.min(DEBRIS_LIFE_MAX_MS, plan.ttlMs * DEBRIS_LIFE_RATIO);

    // 碎屑先入池、焦痕最后入池：池是 FIFO，超上限时先挤最旧的，
    // 所以焦痕（「这里死过东西」的主记忆点）反而比同批碎屑更晚被回收。
    for (let i = 0; i < plan.debrisCount; i++) {
      const radius = (1.6 + this.rng.float() * 2.4) * s;
      const view = this.host.createDisc(x, y, radius, plan.debrisTint, 0.85, this.depth);
      const angle = this.rng.float() * Math.PI * 2;
      const speed = (24 + this.rng.float() * 46) * s;
      this.retire(this.buffer.push({
        view,
        kind: 'debris',
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.55,
        gravity: 240,
        drag: 3.4,
        baseAlpha: 0.85,
        ttlMs: debrisLife,
        remainingMs: debrisLife
      }));
    }

    // 焦痕最后入池（FIFO 下最后被回收）；参数与碎屑互不影响，planResidue 只调一次
    const scorch = this.host.createDisc(x, y + 6 * s, plan.scorchRadius, darkenTint(tint, 0.14), 0.4, Math.max(0, this.depth - 1));
    this.retire(this.buffer.push({
      view: scorch,
      kind: 'scorch',
      vx: 0,
      vy: 0,
      gravity: 0,
      drag: 0,
      baseAlpha: 0.4,
      ttlMs: plan.ttlMs,
      remainingMs: plan.ttlMs
    }));
  }

  /** 每帧调用，deltaMs 单位与 Phaser update 一致（毫秒）。 */
  public update(deltaMs: number): void {
    const d = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    for (const node of this.buffer.snapshot()) {
      if (node.kind === 'scorch') continue;
      const dt = d / 1000;
      // 阻尼用 1/(1+k·dt)：与帧率无关，掉帧时不会因单帧位移过大而穿透
      const damping = 1 / (1 + node.drag * dt);
      node.vx *= damping;
      node.vy = node.vy * damping + node.gravity * dt;
      node.view.x += node.vx * dt;
      node.view.y += node.vy * dt;
      const lifeRatio = node.ttlMs > 0 ? clamp01(node.remainingMs / node.ttlMs) : 0;
      const fade = clamp01(lifeRatio / DEBRIS_FADE_RATIO);
      node.view.setAlpha(node.baseAlpha * fade);
    }
    const expired = this.buffer.tick(d);
    for (const node of expired) node.view.destroy();
    // 焦痕：缓慢整体淡出（由 ttl 比例驱动，避免与碎屑共用一套快速淡出）
    for (const node of this.buffer.snapshot()) {
      if (node.kind !== 'scorch') continue;
      const lifeRatio = node.ttlMs > 0 ? clamp01(node.remainingMs / node.ttlMs) : 0;
      node.view.setAlpha(node.baseAlpha * clamp01(lifeRatio / SCORCH_FADE_RATIO));
    }
  }

  /** 换房 / 重开：立刻清空并销毁全部显示对象。 */
  public clear(): void {
    for (const node of this.buffer.clear()) node.view.destroy();
  }

  /** 超上限被挤出的最旧节点在此销毁（FIFO 回收的唯一出口）。 */
  private retire(evicted: ResidueNode[]): void {
    for (const node of evicted) node.view.destroy();
  }
}
