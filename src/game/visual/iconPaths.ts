/**
 * 内置几何图标的路径数据（T12 / R21）
 *
 * **这里是唯一的真实来源。** `assets/icons/*.svg` 由 `tools/build-icons.mjs`
 * 依据本文件生成，`tests/localSvgIcons.test.ts` 会校验两者一致，防止漂移。
 *
 * 设计约束（对齐 R01）：封闭几何、棱角分明 + 正圆、单主体、
 * 细描边无填充（霓虹勾线感）、24×24 视框。
 *
 * 为什么不用字符/Emoji 当图标：
 * Emoji 在各平台渲染完全不同（iOS 彩色、Windows 单色、Android 另一套）；
 * 装饰性符号区字符（⚗▤⬡⚛）在项目字体子集里实测**全部缺失**，会静默回退
 * 系统字体。两者都违反「跨设备一致」，且不报错。

/** 图标路径表：图标名 → 24×24 视框内的 path d 数组。 */
export const ICON_PATHS = {
  // —— 祝福槽位 ——
  vitality: ['M12 3.5a8.5 8.5 0 100 17 8.5 8.5 0 100-17', 'M12 8v8M8 12h8'],
  awaken: ['M12 2.6l2.3 6.1 6.1 2.3-6.1 2.3-2.3 6.1-2.3-6.1L3.6 11l6.1-2.3z'],
  capacity: ['M12 2.8l9.2 9.2-9.2 9.2L2.8 12z', 'M8.4 8.4h7.2v7.2H8.4z'],
  might: ['M4.2 4.2l7.1 7.1M19.8 4.2l-7.1 7.1', 'M11.3 11.3L5.6 20.4l-1.8.5.5-1.8 6.9-8.7', 'M12.7 11.3l5.7 9.1 1.8.5-.5-1.8-6.9-8.7'],
  swift: ['M3.2 8.4h9.4', 'M3.2 12h7', 'M3.2 15.6h5.4', 'M20.6 4.4l-6.8 15.2'],
  attack: ['M12 2.6l4.4 9.2-4.4 3.2-4.4-3.2z', 'M12 15v6.4', 'M9.2 18.2h5.6'],
  special: ['M12 2.6l7 7.4-7 11.4-7-11.4z', 'M12 7.6l3.4 3.4-3.4 4.2-3.4-4.2z'],
  dash: ['M3.4 12h10.2', 'M17.4 7.6l3.6 4.4-3.6 4.4', 'M3.4 7.4h5.2', 'M3.4 16.6h5.2'],
  passive: ['M12 2.8l7.4 3v5.6c0 4.4-3 7.6-7.4 9.8-4.4-2.2-7.4-5.4-7.4-9.8V5.8z', 'M12 7.2v9.6'],

  // —— 学校符号 ——
  schoolH: ['M12 2.8l9.2 9.2-9.2 9.2L2.8 12z'],
  schoolO: ['M12 2.8a9.2 9.2 0 100 18.4 9.2 9.2 0 100-18.4', 'M12 7.4a4.6 4.6 0 100 9.2 4.6 4.6 0 100-9.2'],
  schoolC: ['M12 2.6l8.2 4.7v9.4L12 21.4 3.8 16.7V7.3z'],
  schoolCat: ['M12 2.6v4.2', 'M12 17.2v4.4', 'M4.3 7.3l3.6 2.1', 'M16.1 14.6l3.6 2.1', 'M19.7 7.3l-3.6 2.1', 'M7.9 14.6l-3.6 2.1', 'M12 8.6a3.4 3.4 0 100 6.8 3.4 3.4 0 100-6.8'],

  // —— 房内装置 ——
  burner: ['M12 3.2c2.8 3.4 4.2 6 4.2 8.2 0 2.4-1.9 4.4-4.2 4.4s-4.2-2-4.2-4.4c0-2.2 1.4-4.8 4.2-8.2', 'M6.4 20.4h11.2', 'M12 15.8v4.6'],
  icebath: ['M12 2.6v18.8', 'M4.4 7.2l15.2 9.6', 'M19.6 7.2L4.4 16.8', 'M9.4 4.8L12 7.4l2.6-2.6', 'M9.4 19.2L12 16.6l2.6 2.6'],
  still: ['M9 3.2h6', 'M10.4 3.2v5.4L6.6 18.4a2 2 0 001.8 2.8h7.2a2 2 0 001.8-2.8L13.6 8.6V3.2', 'M7.8 15.6h8.4'],
  electrolytic: ['M12 3.2v4.4', 'M12 16.4v4.4', 'M4.4 8.2l3.4 2', 'M16.2 13.8l3.4 2', 'M19.6 8.2l-3.4 2', 'M7.8 13.8l-3.4 2', 'M12 9a3 3 0 100 6 3 3 0 100-6'],
  reactor: ['M12 2.6a9.4 9.4 0 100 18.8 9.4 9.4 0 100-18.8', 'M12 6.2v11.6', 'M6.2 12h11.6'],


  // —— 装备槽位（替代原 Emoji 🛡 ⚛ 🎒 🥾）——
  armor: ['M12 2.8l7.4 3v5.6c0 4.4-3 7.6-7.4 9.8-4.4-2.2-7.4-5.4-7.4-9.8V5.8z', 'M12 7.2v9.6'],
  core: ['M12 2.8l9.2 9.2-9.2 9.2L2.8 12z', 'M12 8.2a3.8 3.8 0 100 7.6 3.8 3.8 0 100-7.6'],
  bag: ['M4.6 8.4h14.8l-1.2 11.2H5.8z', 'M8.8 8.4V6.6a3.2 3.2 0 016.4 0v1.8'],
  boots: ['M6.4 3.6h5.2v7.8l6 2.6v6.4H6.4z', 'M11.6 11.4v2.6'],
  // —— 交互物 ——
  terminal: ['M4.4 4.6h15.2v14.8H4.4z', 'M7.6 9l3 3-3 3', 'M13 15h4'],
  merchant: ['M6.4 8.4h11.2l-1.4 11.2H7.8z', 'M9 8.4V6.2a3 3 0 016 0v2.2', 'M12 11.4v4.6'],
  invest: ['M12 3.2l7 4.2v9.2l-7 4.2-7-4.2V7.4z', 'M12 8.6l3.2 3.4-3.2 3.4-3.2-3.4z']
} as const;

export type IconName = keyof typeof ICON_PATHS;

/** Resource IDs are never player-facing labels; legacy/unknown IDs get a neutral icon. */
export function resolveIconName(name: string): IconName {
  return Object.prototype.hasOwnProperty.call(ICON_PATHS, name) ? name as IconName : 'terminal';
}

/**
 * 生成内联 SVG 字符串（供 DOM UI 使用）。
 *
 * DOM 面板（三选一卡、事件面板）走 innerHTML，没法直接用 Phaser 纹理，
 * 所以这里产出与 `assets/icons/*.svg` **完全同形**的内联标记——
 * 两者由同一个 ICON_PATHS 派生，并由测试锁定一致。
 */
export function iconSvg(name: IconName, size = 22, color = 'currentColor'): string {
  const paths = ICON_PATHS[name];
  if (!paths) return '';
  const body = paths.map((d) => `<path d="${d}"/>`).join('');
  return `<svg class="cr-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" `
    + `stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" `
    + `aria-hidden="true" focusable="false">${body}</svg>`;
}
