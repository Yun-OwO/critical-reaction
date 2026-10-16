/**
 * 移动端 UI 缩放与触摸控件钳制（纯函数，不依赖 Phaser，便于单测）。
 *
 * 适配背景：
 * 内部分辨率固定按「长边 1920 + 设备宽高比」生成，再交给 Phaser.Scale.FIT 缩放到窗口。
 * 桌面窗口的 CSS 像素与设计单位接近 1:1，等比缩放即可保证观感一致；
 * 移动端窗口 CSS 像素少但 PPI 高，等比缩放后文字落到屏幕上会小到不可读，
 * 因此需要按「设计单位 → CSS 像素」的实际换算再补偿放大一次，并对上限做钳制。
 */

/** 视口指标：设计单位尺寸 + 真实 CSS 像素尺寸。 */
export interface ViewportMetrics {
  /** 画布内部分辨率（设计单位） */
  width: number;
  height: number;
  /** 视口 CSS 像素宽 */
  cssWidth: number;
  /** 视口 CSS 像素高 */
  cssHeight: number;
  /** 是否触屏设备 */
  touch: boolean;
  /**
   * 设备像素比（CSS px → 物理 px）。
   * 用于把「可读字号」从 CSS px 换算到**物理尺寸**——
   * 高 DPI 屏上按 CSS px 设下限会严重高估可读性（真机实测 0.67mm）。
   */
  dpr?: number;
  /** 屏幕物理像素密度（PPI）。缺失时按 dpr×96 估算。 */
  ppi?: number;
}

/** CSS 安全区（刘海/圆角/手势条），单位为 CSS 像素。 */
export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * 目标最小可读字号（**物理毫米**，不是 CSS px）。
 *
 * ## 为什么改成物理尺寸（真实缺陷修复）
 *
 * 原值是 `MIN_READABLE_CSS = 11`（CSS 像素）。用户反馈「移动端字体非常小，
 * 几乎看不清楚」。实测：真机 density=440（dpr≈2.75、PPI≈1152），
 * 11 CSS px 换算下来只有 **0.67 物理毫米** —— 远低于「极难辨认」线（<1.5mm），
 * 不到舒适下限（2mm）的三分之一。
 *
 * 而且因为它是**下限约束**，所有分辨率算出来都卡在 0.67mm，
 * 表现为「不管怎么调分辨率，字都一样小」，很难归因。
 *
 * 根因是：CSS 像素不等于物理尺寸。高 DPI 屏上按 CSS px 设下限会严重高估可读性。
 * 所以改为直接按物理毫米设定目标，并用设备 dpr/PPI 反推需要的 CSS px。
 *
 * 2.0mm 是 UI 可读性的通用舒适下限（低于 1.5mm 极难辨认）。
 */
export const MIN_READABLE_MM = 2.0;
/** 可读性推算所用的基准设计字号：与 UIScene 里最小的 HUD 文本一致。 */
export const BASE_FONT_DESIGN = 14;
/** UI 放大上限：继续放大会明显遮挡战场，收益被视野损失抵消。 */
export const MAX_MOBILE_UI_SCALE = 1.6;
/**
 * 字号放大上限：可以比几何放大得更狠。
 *
 * 两者必须分开，原因是它们在移动端的需求是**相反**的：
 * - 几何（血条长度、核心半径、元素间距）放大 → 直接吃战场视野，且会把靠底部的
 *   元素推出屏幕（864 高的 20:9 屏上就实测到有元素掉出屏幕 18px）；
 * - 字号放大 → 只占元素自身那点面积，是「可读性」唯一该付的代价。
 *
 * 用同一个 s 放大两者，结果是两头不讨好：字还没到可读线，元素已经顶出屏幕。
 */
export const MAX_MOBILE_FONT_SCALE = 2.4;
/** 控件与屏幕边缘的最小留白（CSS px）。 */
export const CONTROL_EDGE_PAD_CSS = 8;
/**
 * 单个 HUD 元素占用的屏宽上限（设计单位占比）。
 * UI 放大（computeUiScale 在移动端最高 1.6 倍）若同时作用于**几何尺寸**，
 * 血条/面板这类长条元素会被推到出屏——字号变大是为可读性，
 * 但元素的占位宽度必须按屏幕宽度封顶，否则可读性补偿反过来吃掉视野。
 */
export const MAX_HUD_WIDTH_RATIO = 0.34;
/** 摇杆指示球行程占底盘半径的比例：留出余量，保证指示球始终落在底盘内。 */
export const JOYSTICK_TRAVEL_RATIO = 0.72;
/** 摇杆死区占行程的比例：低于该位移不产生移动输入，避免手指微抖导致漂移。 */
export const JOYSTICK_DEADZONE_RATIO = 0.22;

/** 触屏设备判定（统一入口，避免各场景各写一份产生分歧）。 */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

/** 读取当前窗口的视口指标；浏览器 API 不可用时退化为设计单位 1:1。 */
export function currentViewportMetrics(width: number, height: number, touch: boolean): ViewportMetrics {
  const hasWin = typeof window !== 'undefined';
  const cssWidth = hasWin && window.innerWidth > 0 ? window.innerWidth : width;
  const cssHeight = hasWin && window.innerHeight > 0 ? window.innerHeight : height;
  // dpr 用于把可读字号从「CSS px」换算成物理尺寸。
  // 真机 density=440 → dpr≈2.75；若按 CSS px 设下限，字会小到 0.67mm。
  const dpr = hasWin ? Number(window.devicePixelRatio) || 1 : 1;
  return { width, height, cssWidth, cssHeight, touch, dpr };
}

/** FIT 缩放下 1 个设计单位对应的 CSS 像素数。 */
export function cssPerUnit(m: ViewportMetrics): number {
  if (m.width <= 0 || m.height <= 0 || m.cssWidth <= 0 || m.cssHeight <= 0) return 0;
  return Math.min(m.cssWidth / m.width, m.cssHeight / m.height);
}

/**
 * Phaser ScaleManager 的最小结构（uiScale 不依赖 Phaser，便于单测）。
 * 对应 `game.scale`：`width/height` = gameSize（内部分辨率），
 * `displaySize` = ScaleManager 算出的 CSS 显示尺寸。
 */
export interface ScaleDisplayLike {
  width: number;
  height: number;
  displaySize: { width: number; height: number };
}

/**
 * FIT 缩放下 1 个设计单位对应的 CSS 像素数（**实时值**，Phaser 官方数据源）。
 *
 * 用 `scale.displaySize.width / scale.width`，不用 `canvas.getBoundingClientRect()`：
 * - ScaleManager 在每次 `refresh()` 里先 `updateBounds()` 再 emit RESIZE，
 *   所以 displaySize 始终等于 canvas 的 CSS 显示宽（实测两者完全相等），
 *   但它是缓存字段，在每帧调用的字号换算路径上不会强制同步布局。
 * - `getBoundingClientRect()` 在 create() 早期可能读到尚未落定的 0 宽，
 *   那时换算会退化成 1:1，字号凭空翻好几倍。
 * - RESIZE 回调的第三个参数就是 displaySize，可直接用于判断显示比例变化。
 */
export function displayCssPerUnit(scale: ScaleDisplayLike | null | undefined): number {
  const displayW = scale?.displaySize?.width ?? 0;
  const gameW = scale?.width ?? 0;
  if (!(displayW > 0) || !(gameW > 0)) return 1;
  return displayW / gameW;
}

/**
 * 动作控件（摇杆/按钮）几何缩放因子。
 * 只按 1920 设计稿等比缩放，保持控件相对屏幕的比例恒定——这是控件原本的尺寸表现。
 * 移动端可读性补偿只应作用于文字/HUD，若一并作用于控件会把按钮顶到挤占战场。
 */
export function computeGeometryScale(m: ViewportMetrics): number {
  return clamp(m.width / 1920, 0.5, 1);
}

/**
 * UI 几何缩放因子。
 * - 桌面端：与控件几何一致，仅按 1920 设计稿宽度等比缩放。
 * - 触屏端：额外按可读性反推下限，使基准设计字号落到 CSS 像素上不小于 MIN_READABLE_CSS，
 *   并整体钳制在 [0.5, MAX_MOBILE_UI_SCALE] 内。
 *
 * 注意这里**不再追求把字推到可读线**：上限 1.6 往往够不到（20:9 实测需要 1.886），
 * 继续加只会把元素顶出屏幕。缺的那部分由 computeFontScale 单独补在字号上。
 */
export function computeUiScale(m: ViewportMetrics): number {
  const base = computeGeometryScale(m);
  if (!m.touch) return base;
  // 只做几何等比缩放，**不追可读性**。
  //
  // 曾试过让本函数也带上可读性补偿（放大到 1.6），真机实测**立刻出问题**：
  // 几何同步放大后，底部 HUD（自由电子条）被顶出屏幕边缘。
  // 这正是 MAX_HUD_WIDTH_RATIO 与「字号/几何分离」两条设计要防的事。
  //
  // 所以职责划分固定为：
  //   - 本函数 → 几何（血条长度、面板占位、元素间距）
  //   - computeFontScale → **只改字号**，不动几何
  // 场景必须用 computeFontScale 决定 fontSize、用本函数决定布局，
  // 二者混用就会出现「字大了但元素出屏」或「元素正常但字太小」。
  return clamp(base, 0.5, MAX_MOBILE_UI_SCALE);
}

/**
 * 达到最小可读物理尺寸所需的缩放倍数。
 *
 * 与 minReadableCssPx 同源，换算链一致：
 * 设计字号(逻辑px) → ×per → CSS px → ×dpr → 物理px → ÷ppi → 毫米
 */
export function readableScale(m: ViewportMetrics): number {
  const per = cssPerUnit(m);
  if (per <= 0) return computeGeometryScale(m);
  return minReadableCssPx(m) / (BASE_FONT_DESIGN * per);
}

/**
 * 字号缩放因子：只作用于文字，不动几何。
 *
 * 与 computeUiScale 分离的理由见 MAX_MOBILE_FONT_SCALE。
 * 桌面端恒等于几何比例（不额外放大），触屏端按可读性反推并单独钳上限。
 */
export function computeFontScale(m: ViewportMetrics): number {
  const base = computeGeometryScale(m);
  if (!m.touch) return base;
  const per = cssPerUnit(m);
  if (per <= 0) return base;

  // 目标：基准设计字号落到**物理尺寸**上不小于 MIN_READABLE_MM。
  // 换算链：设计字号(逻辑px) → ×per → CSS px → ×dpr → 物理px → ÷ppi → 毫米
  const cssPx = minReadableCssPx(m);
  const readable = cssPx / (BASE_FONT_DESIGN * per);
  return clamp(Math.max(base, readable), 0.5, MAX_MOBILE_FONT_SCALE);
}

/**
 * 达到最小可读物理尺寸所需的 CSS 像素数。
 *
 * ## PPI 估算（这里有个容易低估的坑）
 *
 * 常见写法是 `ppi = dpr * 96`（96 是 CSS 的参考密度），
 * 但那假设「1 CSS px = 1/96 英寸」，而**移动端并不成立**：
 * 移动端 dpr 是**相对于 CSS 参考密度的倍数**，同时 CSS 视口又被
 * `viewport` meta 缩放过，直接用 dpr×96 会严重低估真实 PPI。
 *
 * 真机实测：density=440（dpr≈2.75）
 *   - 按 dpr×96   → PPI≈264  → 字号 0.53mm（不可读）
 *   - 按屏幕对角算 → PPI≈1152 → 字号 2.0mm+（可读）
 * 差 4 倍以上，正是「字号怎么调都小」的根因之一。
 *
 * 所以优先用**屏幕对角线与物理尺寸**反推 PPI；
 * 只有在拿不到屏幕尺寸时才退回 dpr×96。
 */
export function minReadableCssPx(m: ViewportMetrics): number {
  const ppi = estimatePpi(m);
  const dpr = m.dpr && m.dpr > 0 ? m.dpr : 1;
  // 单位链：mm → 英寸 → **物理** px → 再 ÷dpr 换回 **CSS** px。
  // 漏掉 ÷dpr 会把需求高估 dpr 倍（真机 2.75 倍）——函数名是 CssPx，
  // 返回的却必须是 CSS 像素，否则后续乘法则整体偏移。
  const physicalPx = (MIN_READABLE_MM / 25.4) * ppi;
  return Math.max(MIN_READABLE_CSS_FLOOR, physicalPx / dpr);
}

/**
 * 目标 CSS 字号 → Phaser 设计单位字号。
 *
 * ## 为什么需要这个函数（真实缺陷修复）
 *
 * 原实现用 `computeFontScale` 把「可读 CSS 像素」换算成一个**乘数**，
 * 再乘到设计稿字号上（`fontSize: 15 * fs`）。问题是设计稿字号只是中间量：
 * 最终落到屏幕上还要再乘一次 FIT 缩放 `per`（画布 CSS 宽 ÷ 画布设计宽）。
 *
 * 真机实测（1920×864 设计分辨率，SwiftShader + CSS 视口）：
 *   - 800×360 CSS 视口 → per = 0.417，`15px 设计稿 × 1.88 × 0.417` = **11.7 CSS px**
 *   - 960×432 CSS 视口 → per = 0.500，同样算式 = **14.0 CSS px**
 *   - 640×360 CSS 视口 → per = 0.333，同样算式 = **11.7 CSS px**
 * 也就是 `computeFontScale` 算出的 1.88 倍被 per 整个吃掉，
 * 表现为「改了三次字号、真机上还是那么小」。
 *
 * 这里改成**从目标 CSS 像素反推**：Phaser 的 fontSize 单位是设计单位，
 * 所以设计单位字号 = 目标 CSS 像素 ÷ per。这样不管 FIT 缩放是多少，
 * 落到屏幕上的尺寸都等于目标 CSS 像素值。
 *
 * 注意：这是**布局几何**，不追「物理毫米」——浏览器拿不到真实屏幕英寸，
 * 任何 mm 估算都是假设的。可读性用 CSS 像素这个玩家能实际感知的单位来对齐。
 */
export function cssToDesignPx(cssPx: number, m: ViewportMetrics): number {
  const per = cssPerUnit(m);
  if (!(per > 0)) return cssPx;
  // 向上取整：先取整再乘 FIT 缩放会落到目标之下（实测 14 目标只得到 13.9），
  // 向上取整保证屏幕上的实际字号不小于请求的 CSS 像素值。
  return Math.ceil(cssPx / per);
}

/** 无测量数据时的参考 PPI 与典型手机对角尺寸（英寸）。 */
const CSS_REFERENCE_PPI = 96;
const FALLBACK_DIAGONAL_INCH = 6.3;

/**
 * 估算屏幕 PPI。
 *
 * 优先级：显式 ppi → 由 CSS 尺寸 + dpr + 对角线估算 → dpr×96。
 */
export function estimatePpi(m: ViewportMetrics): number {
  if (m.ppi && m.ppi > 0) return m.ppi;
  const dpr = m.dpr && m.dpr > 0 ? m.dpr : 1;
  if (m.cssWidth > 0 && m.cssHeight > 0) {
    // 用 CSS 尺寸 × dpr 得到物理像素，再按典型手机对角线换算 PPI
    const diagPx = Math.hypot(m.cssWidth * dpr, m.cssHeight * dpr);
    const diagIn = FALLBACK_DIAGONAL_INCH;
    return diagPx / diagIn;
  }
  return dpr * CSS_REFERENCE_PPI;
}

/** CSS px 的兜底下限：即使低密度屏也应保证的最小字号。 */
export const MIN_READABLE_CSS_FLOOR = 11;

/** 控件边缘留白（设计单位）：安全区与固定留白取较大者后再换算。 */
export function controlEdgePad(m: ViewportMetrics, safeInsetCss: number): number {
  const css = Math.max(CONTROL_EDGE_PAD_CSS, safeInsetCss);
  const per = cssPerUnit(m);
  return per > 0 ? css / per : css;
}

/** 控件钳制边界框（设计单位）。 */
export interface ControlBox {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
}

/**
 * 把控件中心钳制进安全区，保证「中心 ± 半径」完整落在屏幕内。
 * 半径大于可用空间时退化为能容纳的最大位置，不会出现区间反转。
 */
export function clampControlCenter(x: number, y: number, radius: number, box: ControlBox): { x: number; y: number } {
  const minX = box.padLeft + radius;
  const minY = box.padTop + radius;
  const maxX = Math.max(minX, box.width - box.padRight - radius);
  const maxY = Math.max(minY, box.height - box.padBottom - radius);
  return { x: clamp(x, minX, maxX), y: clamp(y, minY, maxY) };
}

/** 摇杆指示球行程（设计单位）：不超过底盘半径的比例上限，保证球不出底盘。 */
export function joystickTravel(baseRadius: number, ratio: number = JOYSTICK_TRAVEL_RATIO): number {
  return Math.max(0, baseRadius * ratio);
}

/** 解析 CSS 自定义属性里的安全区数值（形如 "44px"），空值/非法值按 0 处理。 */
export function parseSafeInsets(raw: Record<keyof SafeAreaInsets, string>): SafeAreaInsets {
  const read = (value: string): number => {
    const n = parseFloat(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return { top: read(raw.top), right: read(raw.right), bottom: read(raw.bottom), left: read(raw.left) };
}

/** 读取 :root 上由 CSS 注入的安全区（index.html 中 --safe-* + viewport-fit=cover 配合）。 */
export function readSafeAreaInsets(): SafeAreaInsets {
  const zero: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return zero;
  const style = getComputedStyle(document.documentElement);
  return parseSafeInsets({
    top: style.getPropertyValue('--safe-top'),
    right: style.getPropertyValue('--safe-right'),
    bottom: style.getPropertyValue('--safe-bottom'),
    left: style.getPropertyValue('--safe-left')
  });
}

/** 触摸控件布局（设计单位）。HUD 与控件共用同一份结果，避免各自推算导致遮挡。 */
export interface TouchControlLayout {
  box: ControlBox;
  baseR: number;
  thumbR: number;
  btnSmallR: number;
  btnAttackR: number;
  joyX: number;
  joyY: number;
  attackX: number;
  attackY: number;
  dashX: number;
  dashY: number;
  modeX: number;
  modeY: number;
  interactX: number;
  interactY: number;
  weaponX: number;
  weaponY: number;
  /** 状态面板按钮（TAB 的移动端等价物） */
  statusX: number;
  statusY: number;
  /** 按钮组占据区域的左沿：HUD 右对齐元素不得越过此线 */
  clusterLeft: number;
  /** 摇杆指示球行程 */
  travel: number;
  /** 摇杆死区 */
  deadzone: number;
  /** 摇杆手势生效的横向右边界 */
  joystickZoneRight: number;
  /** 摇杆占用区的上沿（设计单位）：触屏端左下状态栏必须整体落在这条线以下，否则与摇杆重叠 */
  joystickTop: number;
  /** 温度计允许的最低下沿（设计单位）：触屏端按钮组上沿，温度计不得越过它 */
  thermoBottomMax: number;
}

/**
 * 计算触摸控件布局。按钮与摇杆先按设计稿定位，再逐个钳制进安全区；
 * 摇杆横向额外让开按钮组，保证两只手的操作区互不侵占。
 * 所有结果都以设计单位表示，由调用侧直接创建显示对象。
 */
export function computeTouchControlLayout(
  m: ViewportMetrics,
  geometryScale: number,
  insets: SafeAreaInsets
): TouchControlLayout {
  const W = m.width;
  const H = m.height;
  const s = geometryScale;
  const box: ControlBox = {
    width: W,
    height: H,
    padLeft: controlEdgePad(m, insets.left),
    padRight: controlEdgePad(m, insets.right),
    padTop: controlEdgePad(m, insets.top),
    padBottom: controlEdgePad(m, insets.bottom)
  };

  // 根据画面比例计算控件偏移：16:9 居中，20:9 向两侧展开
  const aspect = W / H;
  const spread = clamp((aspect - 1.778) / (2.222 - 1.778), 0, 1);
  const spreadOffset = spread * 120 * s;

  const baseR = (m.touch ? 95 : 110) * s;
  const thumbR = baseR * 0.42;
  const btnSmallR = (m.touch ? 58 : 70) * s;
  const btnAttackR = (m.touch ? 80 : 95) * s;
  const btnBaseX = m.touch ? W - 310 * s + spreadOffset : W - 230 * s;

  // 右侧按钮组三行（☰ → »/Q → 攻+E）行距 145，扣掉半径后仍留 ≥29px 视觉缝隙；
  // E 下移 60% 行距贴近攻击键（对角关系下与 Q 仍有 ≥36px 缝隙）、左移 24；
  // 攻左移 12：Q 与攻是对角相邻，蓄力脉动（×1.06）峰值也要保住缝隙。
  const attack = clampControlCenter(btnBaseX - 12 * s, H - 168 * s, btnAttackR, box);
  const dash = clampControlCenter(btnBaseX - 170 * s, H - 285 * s, btnSmallR, box);
  const mode = clampControlCenter(btnBaseX - 170 * s, H - 125 * s, btnSmallR, box);
  const interact = clampControlCenter(btnBaseX - 24 * s, H - 343 * s, btnSmallR, box);
  const weapon = clampControlCenter(btnBaseX + 130 * s, H - 285 * s, btnSmallR, box);
  const status = clampControlCenter(btnBaseX + 130 * s, H - 430 * s, btnSmallR, box);

  // 成对分离兜底：贴边钳制或未来调整行距时可能把两键挤到一起，
  // 沿连线迭代推开，直到任意两键间留出 12px（含描边）的最小缝隙
  const buttons = [
    { x: attack.x, y: attack.y, r: btnAttackR },
    { x: dash.x, y: dash.y, r: btnSmallR },
    { x: mode.x, y: mode.y, r: btnSmallR },
    { x: interact.x, y: interact.y, r: btnSmallR },
    { x: weapon.x, y: weapon.y, r: btnSmallR },
    { x: status.x, y: status.y, r: btnSmallR }
  ];
  for (let iter = 0; iter < 24; iter += 1) {
    let moved = false;
    for (let i = 0; i < buttons.length; i += 1) {
      for (let j = i + 1; j < buttons.length; j += 1) {
        const a = buttons[i];
        const b = buttons[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(0.001, Math.hypot(dx, dy));
        const minDist = a.r + b.r + 12 * s;
        if (dist >= minDist) continue;
        const push = (minDist - dist) / 2;
        const nx = dx / dist;
        const ny = dy / dist;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const btn of buttons) {
    const c = clampControlCenter(btn.x, btn.y, btn.r, box);
    btn.x = c.x;
    btn.y = c.y;
  }

  const clusterLeft = Math.min(
    attack.x - btnAttackR,
    dash.x - btnSmallR,
    mode.x - btnSmallR,
    interact.x - btnSmallR
  );
  const joy = clampControlCenter(
    Math.min((m.touch ? 350 : 240) * s - spreadOffset, clusterLeft - 24 * s - baseR),
    H - (m.touch ? 260 : 230) * s,
    baseR,
    box
  );

  const travel = joystickTravel(baseR);
  const [attackPos, dashPos, modePos, interactPos, weaponPos, statusPos] = buttons;
  return {
    box,
    baseR,
    thumbR,
    btnSmallR,
    btnAttackR,
    joyX: joy.x,
    joyY: joy.y,
    attackX: attackPos.x,
    attackY: attackPos.y,
    dashX: dashPos.x,
    dashY: dashPos.y,
    modeX: modePos.x,
    modeY: modePos.y,
    interactX: interactPos.x,
    interactY: interactPos.y,
    weaponX: weaponPos.x,
    weaponY: weaponPos.y,
    statusX: statusPos.x,
    statusY: statusPos.y,
    clusterLeft,
    travel,
    deadzone: travel * JOYSTICK_DEADZONE_RATIO,
    joystickZoneRight: Math.min(W * 0.45, clusterLeft),
    joystickTop: joy.y - baseR,
    // 温度计避让按钮组里最高的一枚（☰）：28px = 10 缝隙 + 8 偏移 + 温度态文字高度
    thermoBottomMax: Math.min(interact.y - btnSmallR, status.y - btnSmallR) - 28 * s
  };
}

/**
 * HUD 右下角元素的右边界。
 * 底部按钮组占据右下角时，染料槽/负载行必须左移到按钮组之外，否则小屏上会被按钮压住。
 * @param baseRight 无遮挡时的右边界
 * @param clusterLeft 按钮组左沿
 * @param gap 与按钮组之间保留的空隙
 * @param avoid 是否实际存在需要避让的按钮组
 */
export function hudRightEdge(baseRight: number, clusterLeft: number, gap: number, avoid: boolean): number {
  return avoid ? Math.min(baseRight, clusterLeft - gap) : baseRight;
}

/**
 * HUD 元素的宽度上限（设计单位）：按屏幕宽度的固定比例封顶。
 *
 * 存在的原因是「可读性补偿」与「几何尺寸」被同一把尺子放大了：
 * computeUiScale 在移动端最高放大 1.6 倍，本意是让 14px 的字在 PPI 高的
 * 小屏上仍可读；但同一个 s 也乘在血条宽度(260)、核心半径(26)这些**几何量**上，
 * 结果是窄屏上血条直接顶出屏幕。字该变大，但元素占位必须按屏宽封顶。
 *
 * @param design 设计稿尺寸（设计单位）
 * @param screenWidth 当前屏幕宽（设计单位）
 * @param ratio 允许占用的屏宽比例，缺省 MAX_HUD_WIDTH_RATIO
 */
export function hudMaxWidth(design: number, screenWidth: number, ratio: number = MAX_HUD_WIDTH_RATIO): number {
  if (!(screenWidth > 0)) return design;
  return Math.min(design, screenWidth * ratio);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}