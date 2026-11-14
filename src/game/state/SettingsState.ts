import type Phaser from 'phaser';

const STORAGE_PREFIX = 'critical-reaction-setting-';

const settingsListeners = new Set<() => void>();

/** 设置意图同步广播；即使世界暂停，也不能只改菜单文字而不改渲染。 */
export function notifySettingsChanged(): void {
  for (const listener of settingsListeners) listener();
}

export function subscribeSettingsChanged(listener: () => void): () => void {
  settingsListeners.add(listener);
  return () => { settingsListeners.delete(listener); };
}

function readBool(key: string, defaultValue: boolean): boolean {
  try {
    const v = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (v === null) return defaultValue;
    return v !== 'off';
  } catch { return defaultValue; }
}

function writeBool(key: string, value: boolean): void {
  try { window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, value ? 'on' : 'off'); } catch { /* noop */ }
}

function readString(key: string, defaultValue: string): string {
  try { return window.localStorage.getItem(`${STORAGE_PREFIX}${key}`) ?? defaultValue; } catch { return defaultValue; }
}

function writeString(key: string, value: string): void {
  try { window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, value); } catch { /* noop */ }
}

export type AspectRatio = '16:9' | '20:9' | 'auto';

/**
 * 渲染分辨率档（用户 2026-10-28 指令：最高档 = 设备原生分辨率 1:1 渲染；
 * 2026-10-30 改为标准 p 命名）。
 *
 * 命名规则：**按 16:9 等价的长边像素数命名**。
 *   540p = 960、720p = 1280、1080p = 1920、1440p = 2560、2160p = 3840。
 * 「auto 画面比例」下保持设备真实宽高比、只缩放长边，所以 20:9 屏幕选 1080p
 * 实际画布是 1920×864（长边仍是 1080p 级）—— 这样命名与既有默认行为
 * （长边 1920）逐像素一致，不会因为改个标签就把玩家的发热与续航改掉。
 * - `native`：按设备物理像素（screen 尺寸 × devicePixelRatio）1:1 渲染，最清晰、最耗电。
 */
export type ResolutionTier = 'native' | '2160p' | '1440p' | '1080p' | '720p' | '540p';

/** 显示顺序 = 菜单轮选顺序：从高到低。 */
export const RESOLUTION_TIERS: readonly ResolutionTier[] = ['native', '2160p', '1440p', '1080p', '720p', '540p'];

/** 各数字档对应的**长边**目标像素（16:9 的长边：960/1280/1920/2560/3840）。 */
export const TIER_LONG_EDGE: Readonly<Record<Exclude<ResolutionTier, 'native'>, number>> = {
  '540p': 960,
  '720p': 1280,
  '1080p': 1920,
  '1440p': 2560,
  '2160p': 3840
};

export function resolutionTierLabel(tier: ResolutionTier): string {
  switch (tier) {
    case 'native': return '原生 1:1';
    case '2160p': return '2160p（4K）';
    case '1440p': return '1440p（2K）';
    case '1080p': return '1080p（默认）';
    case '720p': return '720p';
    case '540p': return '540p';
  }
}

/** 旧档位（长边数字命名）→ 新档位；只用于读回老存档，不写回。 */
const LEGACY_TIER_MAP: Readonly<Record<string, ResolutionTier>> = {
  '1920': '1080p',
  '1600': '720p',
  '1280': '720p'
};

/** 设备物理像素（screen 是 CSS 尺寸，须乘 dpr 才是真实渲染像素）；取不到时回落 1080p 档基准。 */
function deviceNativeSize(): { long: number; short: number } {
  try {
    const dpr = window.devicePixelRatio || 1;
    const sw = (typeof screen !== 'undefined' && screen.width) || window.innerWidth || 1920;
    const sh = (typeof screen !== 'undefined' && screen.height) || window.innerHeight || 1080;
    const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
    const long = Math.round(Math.max(sw, sh) * dpr);
    const short = Math.round(Math.min(sw, sh) * dpr);
    // 合理区间钳制：防止桌面端缩放/异常 dpr 算出离谱画布
    return { long: clamp(long, 1280, 3840), short: clamp(short, 720, 2400) };
  } catch { return { long: 1920, short: 1080 }; }
}

export interface GameSettings {
  bloomEnabled: boolean;
  ambientEnabled: boolean;
  shadowEnabled: boolean;
  shakeEnabled: boolean;
  electronFeedbackEnabled: boolean;
  hintsEnabled: boolean;
  volume: number;
  effectsEnabled: boolean;
  ambientSoundEnabled: boolean;
  dashSoundEnabled: boolean;
  aspectRatio: AspectRatio;
  /** 开发者选项：右上角调试叠层（FPS 等） */
  devOverlayEnabled: boolean;
  /** 开发者选项：显示物理碰撞箱 */
  devHitboxEnabled: boolean;
  /** 战斗帧率上限（30/45/60/90/120，0 = 无上限即跟随面板 vsync）；大厅恒 ≤60（取 min(60, 本值)）。 */
  frameCap: FrameCap;
  /** 渲染分辨率档：native = 设备物理像素 1:1（最清晰、最耗电）；其余按 16:9 长边像素的标准 p 命名。 */
  resolutionTier: ResolutionTier;
}

const DEFAULTS: GameSettings = {
  bloomEnabled: true,
  ambientEnabled: true,
  shadowEnabled: true,
  shakeEnabled: true,
  electronFeedbackEnabled: true,
  hintsEnabled: true,
  volume: 100,
  effectsEnabled: true,
  ambientSoundEnabled: true,
  dashSoundEnabled: true,
  aspectRatio: 'auto',
  devOverlayEnabled: false,
  devHitboxEnabled: false,
  frameCap: 120,
  resolutionTier: '1080p'
};

/**
 * 根据宽高比返回游戏内部分辨率。
 * 默认 1080p 档（长边 1920）按设备宽高比缩放：完整视野 + 高清渲染（整体降分辨率会同时压缩视野并导致模糊）。
 * 渲染开销的取舍交给质量档（Bloom 后处理 / 光晕层数 / 粒子量）与分辨率档（resolutionTier）。
 * `tier = 'native'` 时按设备物理像素 1:1 渲染（最高档）；数字档按 TIER_LONG_EDGE 中的 16:9 长边缩放。
 */
export function getResolutionForAspectRatio(
  ratio: AspectRatio,
  tier: ResolutionTier = '1080p'
): { width: number; height: number } {
  const native = deviceNativeSize();
  const longTarget = tier === 'native' ? native.long : TIER_LONG_EDGE[tier];
  switch (ratio) {
    case '16:9': return { width: longTarget, height: Math.round(longTarget * 9 / 16) };
    case '20:9': return { width: longTarget, height: Math.round(longTarget * 9 / 20) };
    case 'auto': {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const landscape = w >= h;
      if (tier === 'native') {
        // 原生 1:1：直接用设备物理像素与真实宽高比，不吃短边钳制——
        // 钳制只服务于 1920 档「完整视野与清晰度」的折中，原生档的定义就是忠实像素。
        return {
          width: landscape ? native.long : native.short,
          height: landscape ? native.short : native.long
        };
      }
      // 按设备宽高比缩放到长边目标（短边 ≤900×比例 防止超宽屏过高），无黑边、控件贴真实屏幕角
      const long = Math.max(w, h);
      const short = Math.min(w, h);
      const shortPx = Math.min(
        Math.round(900 * (longTarget / 1920)),
        Math.round(short * (longTarget / long))
      );
      return { width: landscape ? longTarget : shortPx, height: landscape ? shortPx : longTarget };
    }
  }
}

export function getSettings(): GameSettings {
  // v0.2.39：全屏运动模糊整套下线（用户 2026-11-14），连带清掉旧开关的存储位，
  // 免得手改过 localStorage 的玩家留一个永远不会被读到的死键。
  try { window.localStorage.removeItem(`${STORAGE_PREFIX}motion-blur`); } catch { /* noop */ }
  return {
    bloomEnabled: readBool('bloom', DEFAULTS.bloomEnabled),
    ambientEnabled: readBool('ambient', DEFAULTS.ambientEnabled),
    shadowEnabled: readBool('shadow', DEFAULTS.shadowEnabled),
    shakeEnabled: readBool('shake', DEFAULTS.shakeEnabled),
    electronFeedbackEnabled: readBool('electron-feedback', DEFAULTS.electronFeedbackEnabled),
    hintsEnabled: readBool('hints', DEFAULTS.hintsEnabled),
    volume: parseInt(readString('volume', '100'), 10) || 100,
    effectsEnabled: readBool('effects', DEFAULTS.effectsEnabled),
    ambientSoundEnabled: readBool('ambient-sound', DEFAULTS.ambientSoundEnabled),
    dashSoundEnabled: readBool('dash-sound', DEFAULTS.dashSoundEnabled),
    aspectRatio: readString('aspect-ratio', DEFAULTS.aspectRatio) as AspectRatio,
    devOverlayEnabled: readBool('dev-overlay', DEFAULTS.devOverlayEnabled),
    devHitboxEnabled: readBool('dev-hitbox', DEFAULTS.devHitboxEnabled),
    frameCap: readFrameCap(),
    resolutionTier: readResolutionTier()
  };
}

/**
 * 按当前视口重算内部分辨率并应用到画布（比例只在视口真正变化后计算才有意义：
 * 触发全屏 / 退出全屏时窗口尺寸会变，模块加载时算的那份已经过期）。
 * 分辨率未变化时是安全的空操作，可放心重复调用。
 */
export function applyAdaptiveResolution(game: Phaser.Game): void {
  if (!game?.scale) return;
  const settings = getSettings();
  const res = getResolutionForAspectRatio(settings.aspectRatio, settings.resolutionTier);
  if (game.scale.width === res.width && game.scale.height === res.height) return;
  // FIT 必须 setGameSize：resize 是 NONE 模式入口，不更新 displaySize.aspectRatio。
  // 旧调用在横→竖后内部已864×1920，CSS仍是360×162，画面被压扁且控件挤在中间。
  game.scale.setGameSize(res.width, res.height);
}

/** 战斗帧率上限档位。0 = 无上限（每个 rAF 拍步进，跟随面板 vsync）。 */
export type FrameCap = 30 | 45 | 60 | 90 | 120 | 0;

/** 轮选顺序：从小到大，最后是无上限。 */
export const FRAME_CAPS: readonly FrameCap[] = [30, 45, 60, 90, 120, 0];

/** 供菜单显示：0 档要写成「无上限」而不是「0 FPS」。 */
export function frameCapLabel(cap: FrameCap): string {
  return cap === 0 ? '无上限' : `${cap} FPS`;
}

function readFrameCap(): FrameCap {
  const raw = parseInt(readString('frame-cap', String(DEFAULTS.frameCap)), 10);
  return (FRAME_CAPS as readonly number[]).includes(raw) ? (raw as FrameCap) : DEFAULTS.frameCap;
}

const RESOLUTION_TIER_SET = new Set<string>(RESOLUTION_TIERS);

/** 存储里的档位可能来自旧版本或手改 localStorage，非法值一律回落默认档。 */
function readResolutionTier(): ResolutionTier {
  const raw = readString('resolution', DEFAULTS.resolutionTier);
  if (RESOLUTION_TIER_SET.has(raw)) return raw as ResolutionTier;
  // 老存档（2026-10-30 之前用的长边数字档）平滑迁移，不让玩家的档位凭空回默认
  const legacy = LEGACY_TIER_MAP[raw];
  if (legacy) return legacy;
  return DEFAULTS.resolutionTier;
}

const SHORT_KEY_MAP: Record<string, keyof GameSettings> = {
  bloom: 'bloomEnabled',
  shadow: 'shadowEnabled',
  ambient: 'ambientEnabled',
  shake: 'shakeEnabled',
  'electron-feedback': 'electronFeedbackEnabled',
  hints: 'hintsEnabled',
  effects: 'effectsEnabled',
  'ambient-sound': 'ambientSoundEnabled',
  'dash-sound': 'dashSoundEnabled',
  'dev-overlay': 'devOverlayEnabled',
  'dev-hitbox': 'devHitboxEnabled'
};

export function toggleSetting(key: string): void {
  const settingsKey = SHORT_KEY_MAP[key] ?? (key as keyof GameSettings);
  const current = getSettings();
  const val = current[settingsKey];
  if (typeof val === 'boolean') {
    writeBool(key, !val);
  } else if (typeof val === 'number') {
    writeString(key, String(val));
  }
  notifySettingsChanged();
}
