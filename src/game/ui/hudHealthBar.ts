/**
 * 血条几何（用户 m18021 第 4 条）。
 *
 * 用户原话：「血量显示改成更直观的血条长度，血量上限增加用外框延长显示，初始长度较短，
 * 护盾以从当前血量末端往回延伸的较浅色条显示，护盾越多往回延伸越长」。
 *
 * 这里只放纯计算（Phaser 无关），UIScene 逐帧消费它画一个 Graphics；
 * 抽出来的目的是让「上限→外框长度 / 血量→填充 / 护盾→回血段」这段几何能在 node 下单测。
 */

/** 初始（maxValence = 1）时的外框长度（设计尺度 px，与旧点阵总长同量级）。 */
export const HP_BAR_BASE_W = 340;
/** 每多一颗价电子上限，外框延长的像素（设计尺度 px）——「血量上限增加用外框延长显示」。 */
export const HP_BAR_EXTRA_W = 26;
/** 满盾（shieldCharge == shieldCap）时护盾段从填充末端往回延伸的像素（设计尺度 px）。 */
export const HP_BAR_SHIELD_FULL_W = 56;

export interface HealthBarInput {
  /** 当前总电荷（完整电子 + 当前颗剩余电荷）。 */
  total: number;
  /** 血量上限对应的总电荷（maxValence × chargeCapacity）。 */
  max: number;
  /** 价电子上限：决定外框长度。 */
  maxValence: number;
  /** 护盾电荷点数（连续值）。 */
  shieldCharge: number;
  /** 当前护盾上限（点数）：护盾条按 shieldCharge / shieldCap 归一，满盾占满护盾段。 */
  shieldCap: number;
  /** HUD 缩放系数 s。 */
  scale: number;
  /** 屏宽封顶后的最大外框长度（px，已含 s；见 uiScale.hudMaxWidth）。 */
  maxFrameW: number;
}

export interface HealthBarGeometry {
  /** 外框长度（px）：血量上限的可视读数。 */
  frameW: number;
  /** 当前血量填充长度（px）= 比例 × 外框。 */
  fillW: number;
  /** 护盾条长度（px）：从填充末端向左（往回）延伸，受外框与填充长度共同约束。 */
  shieldW: number;
  /** 当前血量比例（0..1）。 */
  ratio: number;
}

export function computeHealthBarGeometry(input: HealthBarInput): HealthBarGeometry {
  const scale = Math.max(0.01, input.scale);
  const maxValence = Math.max(1, Math.floor(input.maxValence));
  // 外框随上限线性延长，再按屏宽封顶（窄屏/移动端不至于顶出屏幕）
  const grow = HP_BAR_BASE_W + (maxValence - 1) * HP_BAR_EXTRA_W;
  const frameW = Math.max(1, Math.min(grow * scale, input.maxFrameW));
  const max = Math.max(1, input.max);
  const ratio = Math.max(0, Math.min(1, input.total / max));
  const fillW = ratio * frameW;
  // 护盾是「回血段」：从填充末端往回画，不能超过填充长度，也不能超过外框。
  // 按当前上限归一（cap 随还原态/装备/遗物变化），满盾占满 HP_BAR_SHIELD_FULL_W。
  const shieldRatio = Math.max(0, Math.min(1, input.shieldCharge / Math.max(1, input.shieldCap)));
  const shieldWant = shieldRatio * HP_BAR_SHIELD_FULL_W * scale;
  const shieldW = Math.max(0, Math.min(shieldWant, Math.min(frameW, fillW)));
  return { frameW, fillW, shieldW, ratio };
}
