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
}

const STORAGE_KEY = 'critical-reaction-visual-quality';

const PROFILES: Record<Exclude<VisualQuality, 'auto'>, VisualProfile> = {
  // 低质量（移动端/低端设备）：关闭 Bloom 后处理、单层光晕、粒子减半 —— 渲染开销优先
  low: { glowLayers: 1, glowAlpha: 0.4, shadowAlpha: 0.18, particleScale: 0.55, ambientAlpha: 0.04, bloomEnabled: false, shadowsEnabled: true, fogParticlesPerSpot: 12, fogParticlesPerBand: 5, fogParticlesPerMist: 6, orbitSegments: 24, maxParticles: 360 },
  medium: { glowLayers: 3, glowAlpha: 0.7, shadowAlpha: 0.32, particleScale: 0.8, ambientAlpha: 0.07, bloomEnabled: true, shadowsEnabled: true, fogParticlesPerSpot: 24, fogParticlesPerBand: 9, fogParticlesPerMist: 10, orbitSegments: 36, maxParticles: 800 },
  high: { glowLayers: 4, glowAlpha: 1, shadowAlpha: 0.42, particleScale: 1, ambientAlpha: 0.1, bloomEnabled: true, shadowsEnabled: true, fogParticlesPerSpot: 38, fogParticlesPerBand: 14, fogParticlesPerMist: 16, orbitSegments: 48, maxParticles: 1400 }
};

let selectedQuality: VisualQuality = 'auto';

function detectQuality(): Exclude<VisualQuality, 'auto'> {
  if (typeof window === 'undefined') return 'medium';
  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  // 真实缺陷：**只要检测到触屏就直接判为 low**。
  // 于是一台旗舰手机（8 核 / 8GB）也会拿到最低档：
  //   bloomEnabled=false → 完全没有 Bloom
  //   glowLayers=1       → attachGlowFor 直接返回 null，物件无 Glow
  //   maxParticles=360 / particleScale=0.55 → 光雾几乎看不见
  // 表现就是「做了这么多光影工作，手机上什么都看不到」。
  //
  // 触屏只说明**输入方式**，不代表渲染能力。
  // 改为以内存/核心数判定，并对触屏做**轻微保守**而非一刀切。
  if (memory <= 2 || cores <= 2) return 'low';
  if (memory >= 8 && cores >= 8 && !touch) return 'high';
  if (memory >= 4 && cores >= 6) return touch ? 'medium' : 'high';
  // 触屏且规格一般 → 中档（性能好于原来的 low，且开启 Bloom）
  return touch ? 'medium' : 'medium';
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
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, quality);
  } catch {
    selectedQuality = 'auto';
  }
}

export function getVisualQuality(): VisualQuality {
  return selectedQuality;
}

export function getVisualProfile(): VisualProfile {
  const quality = selectedQuality === 'auto' ? detectQuality() : selectedQuality;
  return PROFILES[quality];
}

export function visualEffectsSummary(): { bloom: boolean; shadows: boolean } {
  const profile = getVisualProfile();
  return { bloom: profile.bloomEnabled, shadows: profile.shadowsEnabled };
}

export function visualQualityLabel(quality: VisualQuality): string {
  return { auto: '自动', low: '低质量', medium: '中质量', high: '高质量' }[quality];
}

loadVisualQuality();
