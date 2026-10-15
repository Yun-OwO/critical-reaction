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
}

const STORAGE_KEY = 'critical-reaction-visual-quality';

const PROFILES: Record<Exclude<VisualQuality, 'auto'>, VisualProfile> = {
  // 低档减采样/数量，不删除画风；Bloom 只由用户开关关闭。
  low: { glowLayers: 1, glowAlpha: 0.4, shadowAlpha: 0.18, particleScale: 0.55, ambientAlpha: 0.04, bloomEnabled: true, shadowsEnabled: true, fogParticlesPerSpot: 12, fogParticlesPerBand: 5, fogParticlesPerMist: 6, orbitSegments: 24, maxParticles: 360 },
  medium: { glowLayers: 3, glowAlpha: 0.7, shadowAlpha: 0.32, particleScale: 0.8, ambientAlpha: 0.07, bloomEnabled: true, shadowsEnabled: true, fogParticlesPerSpot: 24, fogParticlesPerBand: 9, fogParticlesPerMist: 10, orbitSegments: 36, maxParticles: 800 },
  high: { glowLayers: 4, glowAlpha: 1, shadowAlpha: 0.42, particleScale: 1, ambientAlpha: 0.1, bloomEnabled: true, shadowsEnabled: true, fogParticlesPerSpot: 38, fogParticlesPerBand: 14, fogParticlesPerMist: 16, orbitSegments: 48, maxParticles: 1400 }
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
