import { notifySettingsChanged } from '../state/SettingsState';

export type VisualQuality = 'auto' | 'low' | 'medium' | 'high';

export interface VisualProfile {
  glowLayers: number;
  glowAlpha: number;
  shadowAlpha: number;
  particleScale: number;
  ambientAlpha: number;
  bloomEnabled: boolean;
  shadowsEnabled: boolean;
  orbitSegments: number;
  /** 特效粒子的同时存活硬上限（见 utils/Fx.ts），按设备能力分档。 */
  maxParticles: number;
  /**
   * 共享 AO 层（地面接触遮蔽）的遮蔽强度倍率。
   *
   * ## 为什么要和 `shadowAlpha` 分开
   *
   * 之前 AO 的遮蔽强度直接取 `shadowAlpha`（0.18/0.32/0.42），于是
   * 「地面接触阴影」被「精灵脚下那圈小阴影」的强度绑住了：
   * 精灵阴影要压得轻，免得在角色底下糊成一团黑饼；
   * 但同一组数字用在 AO 层上就太轻——实测 AO 层只有 4.1% 的格子
   * 被压暗、最暗处 lum 168/255、平均 252，几乎读不出来，
   * 也就是用户说的「开销高但效果不明显」。
   *
   * 两者的诉求相反，必须解耦：精灵阴影维持原值，AO 层单独给强度。
   * 遮蔽体数量、每帧遍历的格数都没变，**成本零增长**。
   *
   * 取值来自直接读 AO 画布的实测（`tools/occlusion-check.mjs` 同一套方法，
   * 截图 A/B 在 SwiftShader 上噪声压过信号，已踩坑三次）：
   *   倍率 1.0  → 最暗 lum 168（与纯静态层几乎无差别，读不出来）
   *   倍率 1.75 → 最暗 lum 159（仍然基本看不出差别，等于白改）
   *   倍率 2.5  → 最暗 lum 116
   *   倍率 3.5  → 最暗 lum 102
   * 压暗格子占比始终只有 5%–6%——开阔房间里没有墙可挡，这是覆盖率的天花板，
   * 不是参数问题。所以目标不是「压得更广」，而是让**接触阴影本身够深**，
   * 角色脚下有一块能读出来的实影。3.0 落在 116–130 区间，是本机实测下
   * 「看得见」与「不至于糊成一团黑」之间的折中。
   */
  aoStrength: number;
  /** 共享 AO 层的作用半径倍率（相对精灵阴影半径）。同样不影响成本，只改每体覆盖格数。 */
  aoRadiusScale: number;
}

const STORAGE_KEY = 'critical-reaction-visual-quality';

const PROFILES: Record<Exclude<VisualQuality, 'auto'>, VisualProfile> = {
  // 低档减采样/数量，不删除画风；Bloom 只由用户开关关闭。
  low: { glowLayers: 1, glowAlpha: 0.4, shadowAlpha: 0.18, particleScale: 0.55, ambientAlpha: 0.10, bloomEnabled: true, shadowsEnabled: true, orbitSegments: 24, maxParticles: 360, aoStrength: 2.6, aoRadiusScale: 1.5 },
  medium: { glowLayers: 3, glowAlpha: 0.7, shadowAlpha: 0.32, particleScale: 0.8, ambientAlpha: 0.14, bloomEnabled: true, shadowsEnabled: true, orbitSegments: 36, maxParticles: 800, aoStrength: 3.0, aoRadiusScale: 1.6 },
  high: { glowLayers: 4, glowAlpha: 1, shadowAlpha: 0.42, particleScale: 1, ambientAlpha: 0.18, bloomEnabled: true, shadowsEnabled: true, orbitSegments: 48, maxParticles: 1400, aoStrength: 3.4, aoRadiusScale: 1.7 }
};

let selectedQuality: VisualQuality = 'auto';

function detectQuality(): Exclude<VisualQuality, 'auto'> {
  if (typeof window === 'undefined') return 'medium';
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  // 触屏是输入方式，不代表 GPU 能力。仅把内存 / 核心数作为初始启发值；
  // 不能将此判定当硬件性能实测，也不能用它解释所有视觉问题。
  if (memory <= 2 || cores <= 2) return 'low';
  if (memory >= 8 && cores >= 8 && !touch) return 'high';
  if (memory >= 4 && cores >= 6) return touch ? 'medium' : 'high';
  // 触屏且规格一般 → 中档（性能好于原来的 low，且开启 Bloom）
  return 'medium';
}

export function loadVisualQuality(): VisualQuality {
  if (typeof window === 'undefined') return selectedQuality;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'auto' || stored === 'low' || stored === 'medium' || stored === 'high') selectedQuality = stored;
  } catch {
    selectedQuality = 'auto';
  }
  return selectedQuality;
}

export function setVisualQuality(quality: VisualQuality): void {
  selectedQuality = quality;
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, quality);
  } catch {
    // 存储不可用不应撤销玩家本次选择。
  }
  notifySettingsChanged();
}

export function getEffectiveVisualQuality(): Exclude<VisualQuality, 'auto'> {
  return selectedQuality === 'auto' ? detectQuality() : selectedQuality;
}

export function getVisualQuality(): VisualQuality {
  return selectedQuality;
}

export function getVisualProfile(): VisualProfile {
  return PROFILES[getEffectiveVisualQuality()];
}

export function visualEffectsSummary(): { bloom: boolean; shadows: boolean } {
  const profile = getVisualProfile();
  return { bloom: profile.bloomEnabled, shadows: profile.shadowsEnabled };
}

export function visualQualityLabel(quality: VisualQuality): string {
  return { auto: '自动', low: '低质量', medium: '中质量', high: '高质量' }[quality];
}

loadVisualQuality();
