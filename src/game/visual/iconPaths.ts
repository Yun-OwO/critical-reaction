/**
 * 每个 24 格科学符号由三束独立笔画构成：光管中心线、后景/测量线、发光节点。
 * 主线里的闭合面仅染一层透明色，不用剪影描边，避免缩小后内外两圈糊成实心块。
 */
type Mark = readonly [tube: string, trace: string, spark: string];

export const ICON_PATHS = {
  // 生命脉冲、观察孔径、双层储能、冲击波和加速流线。
  vitality: [
    'M3 12H7L10 6L14 18L17 12H21',
    'M3 9H8V3H16V9H21M3 15H8V21H16V15H21',
    'M20 11H22V13H20Z'
  ],
  awaken: [
    'M2 12Q12 -1 22 12Q12 25 2 12ZM15 12A3 3 0 1 1 9 12A3 3 0 0 1 15 12',
    'M12 2V4M12 20V22M4 4L6 6M18 18L20 20',
    'M15 9A1.4 1.4 0 1 1 12.2 9A1.4 1.4 0 1 1 15 9Z'
  ],
  capacity: [
    'M3 5H14A2.5 2.5 0 0 1 14 10H3ZM3 14H11A2.5 2.5 0 0 1 11 19H3Z',
    'M19 4H22M20.5 4V20M19 20H22M7 5V10M7 14V19',
    'M16 15H18V18H16Z'
  ],
  might: [
    'M12 2V13M7 9L12 14L17 9M3 18Q12 14 21 18',
    'M4 8L6 12M20 8L18 12M5 21Q12 19 19 21',
    'M10.5 12H13.5V15H10.5Z'
  ],
  swift: [
    'M3 15Q10 5 21 5Q15 9 10 18H6',
    'M3 7H8M2 20H7M14 17Q17 12 22 12',
    'M18 18A1.6 1.6 0 1 1 14.8 18A1.6 1.6 0 1 1 18 18Z'
  ],
  // 切线、聚变星芒、相位位移、周期反馈。
  attack: [
    'M3 21Q8 7 21 3Q13 15 3 21Z',
    'M4 5L8 9M14 15L19 20M8 21Q15 19 19 13',
    'M5.5 5A1.5 1.5 0 1 1 2.5 5A1.5 1.5 0 1 1 5.5 5Z'
  ],
  special: [
    'M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z',
    'M4 4L7 7M17 17L20 20M17 7L20 4M4 20L7 17',
    'M12 10.3L13.7 12L12 13.7L10.3 12Z'
  ],
  dash: [
    'M3 7H9L15 12L9 17H3L9 12ZM15 5L22 12L15 19',
    'M2 12H5M4 3H9M4 21H9',
    'M19 11H21.5V13H19Z'
  ],
  passive: [
    'M12 3A9 9 0 0 1 21 12M12 21A9 9 0 0 1 3 12M17 12A5 5 0 1 1 7 12A5 5 0 1 1 17 12Z',
    'M3 9A9 9 0 0 1 9 3M15 21A9 9 0 0 0 21 15',
    'M13.5 12A1.5 1.5 0 1 1 10.5 12A1.5 1.5 0 1 1 13.5 12Z'
  ],
  // 氢的单键、氧的双键、碳的三支键、催化回路。
  schoolH: [
    'M10 15A4 4 0 1 1 2 15A4 4 0 1 1 10 15ZM22 9A4 4 0 1 1 14 9A4 4 0 1 1 22 9ZM9.6 13.2L14.4 10.8',
    'M3 10Q9 5 15 4M9 20Q16 19 21 14',
    'M7.4 15A1.4 1.4 0 1 1 4.6 15A1.4 1.4 0 1 1 7.4 15Z'
  ],
  schoolO: [
    'M9.5 12A3.75 5 0 1 1 2 12A3.75 5 0 1 1 9.5 12ZM22 12A3.75 5 0 1 1 14.5 12A3.75 5 0 1 1 22 12ZM9 10H15M9 14H15',
    'M5 4H9M15 20H19M5 20H9M15 4H19',
    'M11 3H13V5H11ZM11 19H13V21H11Z'
  ],
  schoolC: [
    'M12 7L16.5 9.5V14.5L12 17L7.5 14.5V9.5ZM12 7V3M7.5 14.5L3 19M16.5 14.5L21 19',
    'M7 5L4 10M17 5L20 10M9 20H15M10 10L14 12L10 14',
    'M10.5 2H13.5V5H10.5ZM2 18H5V21H2ZM19 18H22V21H19Z'
  ],
  schoolCat: [
    'M3 12A9 9 0 0 1 19 6L20 7M15 7H20V2M21 12A9 9 0 0 1 5 18L4 17M9 17H4V22',
    'M7 13Q12 3 17 11M17 11Q12 21 7 13',
    'M14 12A2 2 0 1 1 10 12A2 2 0 1 1 14 12Z'
  ],
  // 设施：液位、冷凝导管、极板与通风流线。
  burner: [
    'M12 2C14 7 19 9 18 13A6 5 0 0 1 6 13Q6 10 9 7L10 10Z',
    'M8 18H16M12 18V22M4 22H20M12 10L10 14L12 16L14 14',
    'M11 13H13V16H11Z'
  ],
  icebath: [
    'M3 11V16Q3 21 8 21H16Q21 21 21 16V11M3 14Q7 12 12 14T21 14',
    'M12 2V11M8 4L16 9M8 9L16 4M7 17H10',
    'M11 5H13V8H11ZM14 16H17V18H14Z'
  ],
  still: [
    'M7 3H14M8 3V10L3 19Q2 21 5 21H15Q18 21 17 19L12 10V3M6 15H15',
    'M12 7H19V14H22M17 10H21M9 18H11',
    'M20 15Q16 21 20 21Q24 21 20 15Z'
  ],
  electrolytic: [
    'M6 3H4V14H7V3M18 3H20V14H17V3M3 17V21H21V17',
    'M2 10H4M20 10H22M10 6H14M12 4V8M10 18H14',
    'M13 9L9 14H12L11 17L15 12H12Z'
  ],
  reactor: [
    'M12 9C9 9 6 6 7 3C11 1 16 4 15 8ZM15 12Q19 8 22 13Q21 19 14 16ZM10 15Q12 21 5 21Q1 16 7 13Z',
    'M5 5L3 9M20 19L17 21M17 3L20 6',
    'M13.5 12A1.5 1.5 0 1 1 10.5 12A1.5 1.5 0 1 1 13.5 12Z'
  ],
  vent: [
    'M3 7H13C18 7 16 1 12 3M2 12H19C23 12 23 6 20 6M4 17H13C18 17 16 23 12 21',
    'M7 4H9M18 16Q21 17 21 20M7 20H9',
    'M4 10.5H7V13.5H4Z'
  ],
  // 装备：双层防护膜、束缚核、透明储仓、推进靴。
  armor: [
    'M12 3L21 6V11Q21 18 12 22Q3 18 3 11V6Z',
    'M7 8L12 6L17 8M7 11Q7 15 12 18Q17 15 17 11M12 6V10',
    'M10 10H14V14H10Z'
  ],
  core: [
    'M7 4A9.5 9.5 0 0 1 21 12M17 20A9.5 9.5 0 0 1 3 12M7 9L15 7L17 15L9 17Z',
    'M2 16Q12 9 22 8M7 9L7 14L9 17M17 15V17L9 19L9 17',
    'M11 11H13.5V13.5H11ZM18 7H21V10H18Z'
  ],
  bag: [
    'M4 8H20V18Q20 21 17 21H7Q4 21 4 18ZM8 8V5Q8 3 10 3H14Q16 3 16 5V8',
    'M4 12H20M8 16V18M16 16V18',
    'M10.5 10.5H13.5V14H10.5Z'
  ],
  boots: [
    'M5 3H13V12Q14 15 18 15Q21 15 21 19H4L5 3Z',
    'M5 22H20M5 7H9M5 11H9M16 8L20 4M17 12L22 7',
    'M16 2H19V5H16Z'
  ],
  // 遗物：同一物理量用不同的轨迹和断点标注。
  relicHeart: [
    'M12 7C6 -1 1 6 3 11Q4 15 12 21Q20 15 21 11C23 6 18 -1 12 7Z',
    'M3 12H8L10 9L13 16L15 12H21',
    'M14 11H17V13H14Z'
  ],
  relicGlove: [
    'M7 13V6Q7 3 10 4V10M10 5Q11 1 14 3V10M14 6Q16 3 18 6V12M18 9Q21 7 21 11V14Q21 21 14 21H10L3 13Q2 9 5 10L7 13',
    'M10 18V15L14 13L18 15',
    'M12.5 11.5H15.5V14.5H12.5Z'
  ],
  relicShard: [
    'M3 16L8 3L13 9L9 21ZM14 13L19 6L22 16L16 21Z',
    'M8 3L9 14L3 16M19 6L17 15L22 16',
    'M2 4H5V7H2Z'
  ],
  relicOrbit: [
    'M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12ZM3 17C0 13 16 2 21 5C25 9 8 22 3 17Z',
    'M5 4C8 1 23 16 19 20C16 23 2 7 5 4Z',
    'M22 7A2 2 0 1 1 18 7A2 2 0 1 1 22 7Z'
  ],
  relicBolt: [
    'M12 3H19L13 10H20L6 22L9 14H3Z',
    'M2 4H7M16 20H21M17 17H22',
    'M3 17H6V20H3Z'
  ],
  relicFlame: [
    'M12 2Q16 6 16 12L20 9C25 26 0 26 4 10Q6 15 8 11Q8 7 12 2Z',
    'M8 20Q7 17 12 12Q17 17 16 20M4 4L6 6',
    'M12 15Q8 20 12 21Q16 20 12 15Z'
  ],
  relicFrost: [
    'M12 6L17 9V15L12 18L7 15V9ZM12 2V6M12 18V22M3 7L7 9M17 15L21 17M3 17L7 15M17 9L21 7',
    'M9 3L12 5L15 3M9 21L12 19L15 21M3 10L5 8L4 5M21 14L19 16L20 19',
    'M12 10L14 12L12 14L10 12Z'
  ],
  relicResonance: [
    'M8 3V11A4 4 0 0 0 16 11V3M12 15V21',
    'M4 4Q1 8 4 12M20 4Q23 8 20 12M9 21H15',
    'M11 6H13V10H11Z'
  ],
  relicShield: [
    'M7 4Q-2 12 7 20M17 4Q26 12 17 20M10 7Q5 12 10 17M14 7Q19 12 14 17',
    'M12 2V5M12 19V22M3 12H7M17 12H21',
    'M13.5 12A1.5 1.5 0 1 1 10.5 12A1.5 1.5 0 1 1 13.5 12Z'
  ],
  relicCore: [
    'M3 3H10V10H3ZM14 14H21V21H14Z',
    'M14 3H21V10M3 14V21H10M10 10L14 14M7 14L14 7',
    'M10.5 10.5H13.5V13.5H10.5Z'
  ],
  relicElectrode: [
    'M3 4H14V9H3ZM10 15H21V20H10Z',
    'M14 6.5H21M3 17.5H10M18 4V9M6 15V20',
    'M12 10L14 12L12 14L10 12Z'
  ],
  relicCell: [
    'M3 5H10V21H3ZM14 5H21V21H14Z',
    'M5 2H8M16 2H19M6.5 8V14M17.5 8V11',
    'M5 15H8V19H5ZM16 12H19V19H16Z'
  ],
  lock: [
    'M6 10V8A6 6 0 0 1 18 8V10M4 10H20V18Q20 21 17 21H7Q4 21 4 18Z',
    'M12 15V18M9 7Q10 5 12 5',
    'M14 14.5A2 2 0 1 1 10 14.5A2 2 0 1 1 14 14.5Z'
  ],
  terminal: [
    'M3 4H21V17H3ZM9 21H15',
    'M7 8L10 10.5L7 13M12 17V21',
    'M13 12H18V14H13Z'
  ],
  merchant: [
    'M4 4H20L22 10Q20 14 17 11Q15 14 12 11Q9 14 7 11Q4 14 2 10ZM5 15V21H19V15',
    'M8 4L7 8M12 4V8M16 4L17 8',
    'M10 15H14V18H10Z'
  ],
  invest: [
    'M3 15H7V21H3ZM10 11H14V21H10ZM17 7H21V21H17Z',
    'M3 10L12 3H18M13 6L18 3',
    'M2 8H5V11H2Z'
  ]
} as const satisfies Record<string, Mark>;

export type IconName = keyof typeof ICON_PATHS;

export function resolveIconName(name: string): IconName {
  return Object.prototype.hasOwnProperty.call(ICON_PATHS, name) ? name as IconName : 'terminal';
}

/** 独立预览三种灯管色；游戏里交给学派、稀有度和状态。 */
export function printSignal(name: IconName): string {
  switch (name) {
    case 'attack': case 'might': case 'special': case 'schoolH': case 'burner': case 'reactor':
    case 'relicHeart': case 'relicFlame': case 'lock': return '#ff622c';
    case 'capacity': case 'schoolC': case 'electrolytic': case 'armor': case 'bag':
    case 'relicGlove': case 'relicBolt': case 'relicElectrode': case 'merchant': case 'invest': return '#ffd77d';
    default: return '#34efff';
  }
}

/** 所有尺寸共用一组光学层。两次低透明扩描近似光晕，免去每个内联图标的滤镜和 ID。 */
export const ICON_LAYERS = [
  { path: 0, width: 4.2, alpha: 0.075, core: false },
  { path: 0, width: 2.9, alpha: 0.19, core: false },
  { path: 1, width: 1.18, alpha: 0.86, core: false },
  { path: 0, width: 1.85, alpha: 1, core: false },
  { path: 0, width: 0.78, alpha: 0.98, core: true },
  { path: 2, width: 1.6, alpha: 0.54, core: false },
  { path: 2, width: 0, alpha: 1, core: true }
] as const;

export function iconSvg(name: IconName, size = 22, color = 'currentColor'): string {
  if (!Object.prototype.hasOwnProperty.call(ICON_PATHS, name)) return '';
  const body = ICON_LAYERS.map(({ path, width, alpha, core }) => {
    const paint = core ? '#f4ffff' : color;
    const attrs = width ? `stroke="${paint}" stroke-width="${width}"` : `fill="${paint}"`;
    return `<path d="${ICON_PATHS[name][path]}" ${attrs} opacity="${alpha}"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" class="cr-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}
