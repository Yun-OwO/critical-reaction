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
  fogParticlesPerSpot: number;
  fogParticlesPerBand: number;
  fogParticlesPerMist: number;
  orbitSegments: number;
  /** 特效粒子的同时存活硬上限（见 utils/Fx.ts），按设备能力分档。 */
  maxParticles: number;
  /**
   * 逸散光雾云层（密度场合成结果）的整层不透明度上限。
   *
   * 规格 §D2 明确：装饰光雾属于「装饰层」，必须有可测的上限，
   * 不能因为密度堆叠就盖住玩家与危险区。分档而不是一刀切，
   * 是为了让低档设备仍能看到云（只是更淡），而不是退回旧的固定贴图特效。
   *
   * ## 取值随混合模式下调后又随实测回补（0.46/0.58/0.7 → 0.34/0.44/0.54 → 0.46/0.60/0.72）
   *
   * 云层从 ADD 改成 NORMAL 遮挡体之后，同一个数字的含义完全变了：
   * ADD 下它乘的是「屏幕要加亮多少」，NORMAL 下它乘的是
   * **「要盖住背景多少」**。0.7 的遮挡度足以把地砖的贴花与 AO 一起抹平，
   * 那不是雾，是一层白纱。
   *
   * ## 为什么 0.72 现在是安全的（真机标定）
   *
   * 「0.7 = 白纱」那条结论是在 **absorb 0.5**（密度一撞上就整屏 a≈1.0）时得到的：
   * 整层 alpha 全是 1.0，再乘 0.7 就是一片均匀遮挡。
   * 现在 absorb 是 0.32，真机实测非零格的典型密度只有 2.26 ⇒
   * a = 1-exp(-0.32×2.26) = 0.51，×0.72 = **0.37**；
   * 只有最密的几格（d≈12.9 → a≈0.98）才接近 0.72 的上限。
   * 也就是说这层雾是**有梯度的稀疏遮挡**，不是均匀纱：
   * 真机截图上读得出柔和亮雾，同时地砖贴花与 AO 仍然透得出来。
   * 这条边界依赖 GameScene 里 absorb 与本值的配合，改其中一个必须重测。
   *
   * 【m03170 之后】雾色已改成亮色（`0xc9/0xd8/0xe6`，luma 0.84），
   * 于是「遮挡」与「提亮」现在是同一件事的两面：不透明度越高，亮雾越实。
   * 上界不再由 bloom 阈值决定，而由「别把地砖抹平」决定 —— 0.72 仍是上界，
   * 因为满格密度下 0.72 的有效遮挡已经能把贴花压掉七成。
   */
  vaporCloudAlpha: number;
  /**
   * 可辨颗粒（清晰微粒）相对雾层的权重。
   *
   * 规格 §D1 要求「近处有可辨颗粒，中距离融合为柔和云雾」——两者都在，
   * 但主次必须定下来：颗粒权重过高时，一簇几十颗会先读成「一把火星」，
   * 把雾整个盖掉，用户看到的就退回成旧的花火特效。
   *
   * 基准倍率已从 0.45 降到 0.26（颗粒本身也从发光青改成冷灰），
   * 所以这里的数字维持原档位即可，不必再降。
   *
   * ## 1.1/0.9/0.75 → 1.9/1.8/1.6（真机标定）
   *
   * 颗粒不透明度 = 0.26 × 本值，真机实测上限原本只有 0.23（medium），
   * 合成后相对背景 luma 0.185 只差约 1 个色阶 —— 同样「在画但看不见」。
   * 抬到 1.8 后上限 0.47。**雾色本身已经改成亮色（FOG_LUMA 0.84）**，
   * 且全屏 bloom 链已按用户 m03170「只做预烘焙」移除，所以这里不再有
   * 「被 bloom 提成砖墙」的上限约束 —— 颗粒的亮度由 `mixFogTint` 钉死，
   * 本值只负责不透明度：雾该有多实，而不是雾该有多亮。
   */
  vaporGrainAlpha: number;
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
  low: { glowLayers: 1, glowAlpha: 0.4, shadowAlpha: 0.18, particleScale: 0.55, ambientAlpha: 0.10, bloomEnabled: true, shadowsEnabled: true, fogParticlesPerSpot: 12, fogParticlesPerBand: 5, fogParticlesPerMist: 6, orbitSegments: 24, maxParticles: 360, vaporCloudAlpha: 0.46, vaporGrainAlpha: 1.9, aoStrength: 2.6, aoRadiusScale: 1.5 },
  medium: { glowLayers: 3, glowAlpha: 0.7, shadowAlpha: 0.32, particleScale: 0.8, ambientAlpha: 0.14, bloomEnabled: true, shadowsEnabled: true, fogParticlesPerSpot: 24, fogParticlesPerBand: 9, fogParticlesPerMist: 10, orbitSegments: 36, maxParticles: 800, vaporCloudAlpha: 0.60, vaporGrainAlpha: 1.8, aoStrength: 3.0, aoRadiusScale: 1.6 },
  high: { glowLayers: 4, glowAlpha: 1, shadowAlpha: 0.42, particleScale: 1, ambientAlpha: 0.18, bloomEnabled: true, shadowsEnabled: true, fogParticlesPerSpot: 38, fogParticlesPerBand: 14, fogParticlesPerMist: 16, orbitSegments: 48, maxParticles: 1400, vaporCloudAlpha: 0.72, vaporGrainAlpha: 1.6, aoStrength: 3.4, aoRadiusScale: 1.7 }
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
