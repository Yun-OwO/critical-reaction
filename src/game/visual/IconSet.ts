/**
 * 内置几何图标（T12 / 规格 R21「关键图标全用本地几何 SVG」）
 *
 * ## 为什么不用字符当图标
 *
 * 原实现用 `❤ ⚔ 💨 🗡 🔮 🛡 🔥 ❄ ⚡ ☢ ⚗ ▤ ⚛ ⬡ ✦` 等字符当图标。
 * 这些字符有两类问题，且**都不会报错**：
 * 1. **Emoji**（❤⚔💨🗡🔮🛡🔥❄⚡☢）：各平台渲染完全不同 ——
 *    iOS 是彩色字形，Windows 大多是单色符号，Android 又是另一套；
 * 2. **装饰性符号区字符**（⚗▤⬡⚛）：实测在 Noto Sans SC 与 ZCOOL 的
 *    子集里**全部缺失**，浏览器会静默回退到系统字体。
 *
 * 两者都直接违反 R21「跨设备一致」。SVG 是本地资源，各设备渲染一致。
 *
 * ## 加载失败的处理
 *
 * `ensureIconTextures()` 在 BootScene 预加载阶段跑：
 * 纹理缺失时返回 false，调用方**必须**回退到几何图形（矩形/圆）
 * 而不是静默显示空白——图标消失比图标丑更糟。
 */

/** 图标名 → 纹理键前缀。文件名即图标名。 */
export const ICON_NAMES = [
  'vitality', 'awaken', 'capacity', 'might', 'swift',
  'attack', 'special', 'dash', 'passive',
  'schoolH', 'schoolO', 'schoolC', 'schoolCat',
  'burner', 'icebath', 'still', 'electrolytic', 'reactor',
  'terminal', 'merchant', 'invest'
] as const;

export type IconName = (typeof ICON_NAMES)[number];

/** 图标纹理键：`icon:vitality` 形式，与 Phaser 纹理命名空间隔离。 */
export function iconKey(name: IconName): string {
  return `icon:${name}`;
}

/** SVG 的资源 URL 前缀（与 FontLoader 同样经 BASE_URL 拼接，vite base 是 './'）。 */
function iconUrl(name: IconName): string {
  return `${import.meta.env.BASE_URL}assets/icons/${name}.svg`;
}

/** 极小的 Scene 形状接口：避免为这一个工具引入完整的 Phaser.Scene 类型依赖。 */
interface IconHost {
  load: {
    svg: (key: string, url: string, opts?: Record<string, unknown>) => unknown;
  };
  textures: { exists: (k: string) => boolean };
}

/**
 * 预加载全部图标纹理。
 *
 * @returns 是否已全部就绪。false 时调用方应使用几何回退。
 */
export function ensureIconTextures(scene: IconHost): Promise<boolean> {
  const missing = ICON_NAMES.filter((n) => !scene.textures.exists(iconKey(n)));
  if (missing.length === 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let done = 0;
    const settle = (): void => {
      done += 1;
      if (done < missing.length) return;
      const absent = ICON_NAMES.filter((n) => !scene.textures.exists(iconKey(n)));
      if (absent.length > 0) {
        console.warn('[icon] 纹理未就绪，将使用几何回退：', absent);
      }
      resolve(absent.length === 0);
    };
    for (const name of missing) {
      const loader = scene.load.svg(iconKey(name), iconUrl(name), { width: 48, height: 48 });
      const target = loader as { once?: (e: string, fn: () => void) => void; on?: (e: string, fn: () => void) => void };
      const onDone = (): void => settle();
      if (target.once) target.once('filecomplete', onDone);
      else if (target.on) target.on('filecomplete', onDone);
      // 兜底：若事件接口不可用，至少不永久挂起
      else onDone();
    }
  });
}