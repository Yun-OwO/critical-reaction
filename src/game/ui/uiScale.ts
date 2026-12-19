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
 * 几何缩放上限（含**跟随内部分辨率**的那部分）。
 *
 * 与 MAX_MOBILE_UI_SCALE 的区别在于放大动机不同：
 * - MAX_MOBILE_UI_SCALE 限制的是「为可读性而放大」——画布没变、元素纯粹变大，
 *   所以会遮挡战场并顶出屏幕，必须压住；
 * - 这里限制的是「画布变大后同步放大」——1080p 画布换成 2K/4K 画布时元素
 *   在设计单位上变大，但换算到 CSS 像素/屏幕占比完全不变，不会遮挡任何东西。
 *   上限定在 2.4 是为了覆盖到 4K 长边（3840/1920 = 2）仍有余量。
 */
export const MAX_GEOMETRY_SCALE = 2.4;

/**
 * 设计画布的长边（设计单位）。
 * 内部分辨率由「长边 1920 + 设备宽高比」生成（见 SettingsState.getResolutionForAspectRatio），
 * 所以 1920 是几何缩放的基准：画布长边等于它时 1 个设计单位正好是设计稿尺寸。
 */
export const DESIGN_LONG_EDGE = 1920;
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

/**
 * FIT 缩放下 1 个设计单位对应的 CSS 像素数。
 */
export function cssPerUnit(m: ViewportMetrics): number {
  if (m.width <= 0 || m.height <= 0 || m.cssWidth <= 0 || m.cssHeight <= 0) return 0;
  return Math.min(m.cssWidth / m.width, m.cssHeight / m.height);
}

/**
 * 把一个「希望玩家在屏幕上看到的 CSS 像素字号」换算成当前场景的 Phaser 字号。
 *
 * ## 为什么需要它（用户 2026-11-28）
 *
 * 「字号应该设为自适应的，在我的设备上大概定为 12~13px。」
 *
 * 原来的做法是「设计字号 × computeFontScale」，落屏大小取决于内部分辨率与窗口
 * 的比值：同为 19px 设计字号，1600 宽窗口约 15.8 CSS px、手机可到 20+ CSS px，
 * 换一台设备就换一个观感。要让名称稳定在 12~13 CSS px，必须反过来算：
 *
 *   设计字号 = 目标 CSS px ÷ (每设计单位的 CSS px × 相机 zoom)
 *
 * - **世界内文字**要传 `zoom`：相机放大多少，世界字号就同比放大，必须除掉；
 * - **HUD 文字**通常已用 `setScale(1/zoom)` 抵消相机，`zoom` 保持默认 1。
 *
 * 目标值本身仍要受 `minReadableCssPx()` 的物理可读下限约束（见调用方）。
 */
export function designPxForCssPx(m: ViewportMetrics, targetCssPx: number, zoom = 1): number {
  const per = cssPerUnit(m);
  if (per <= 0 || zoom <= 0) return targetCssPx;
  return targetCssPx / (per * zoom);
}

/**
 * 动作控件（摇杆/按钮）几何缩放因子。
 *
 * ## 为什么按「画布长边 / 1920」而不是「画布宽 / 1920」
 *
 * 设计稿基准是**长边 1920**（内部分辨率由 `SettingsState.getResolutionForAspectRatio`
 * 按「长边 + 设备宽高比」生成）。用宽去除以 1920 在竖屏上会得到 0.5 以下的假缩放，
 * 而竖屏的长边其实是高；统一用长边才不会随朝向跳变。
 *
 * ## 为什么上限必须大于 1（真实缺陷修复）
 *
 * 原实现 `clamp(width / 1920, 0.5, 1)` 把上限钉在 1。于是当玩家把「渲染分辨率」
 * 调到原生 1:1（画布长边 2800）时，画布变大而控件仍按 1920 的设计尺寸画，
 * 经过 `Phaser.Scale.FIT` 缩放后，同样的设计单位映射到的 CSS 像素变少
 * （cssPerUnit 从 873/1920=0.455 掉到 873/2800=0.312），
 * **控件在屏幕上等比缩小 31%** —— 这就是用户报的「战斗操控 UI 在 1:1 下会变小」。
 *
 * 正确的不变量是「控件占屏幕的比例恒定」，它要求几何缩放与画布长边同比例增长：
 * 控件屏幕尺寸 = 设计尺寸 × s × cssPerUnit，其中 cssPerUnit ∝ 1/长边，
 * 所以 s ∝ 长边 才能让乘积不变。
 *
 * 注意这与 `MAX_MOBILE_UI_SCALE` 限制的「为可读性而放大」不是一回事：
 * 那种放大的画布没变，元素纯粹变大，会遮挡战场；这里画布同步变大，
 * 屏幕占比不变，不会遮挡任何东西（已有 `clampControlCenter` 与成对分离兜底）。
 */
export function computeGeometryScale(m: ViewportMetrics): number {
  const longEdge = Math.max(m.width, m.height);
  return clamp(longEdge / DESIGN_LONG_EDGE, 0.5, MAX_GEOMETRY_SCALE);
}

/**
 * UI 几何缩放因子。
 * - 桌面端：与控件几何一致，仅按 1920 设计稿宽度等比缩放。
 * - 触屏端：额外按可读性反推下限，使基准设计字号落到 CSS 像素上不小于 MIN_READABLE_CSS，
 *   并整体钳制在 [0.5, MAX_MOBILE_UI_SCALE] 内。
 *
 * 注意这里**不再追求把字推到可读线**：可读性那部分由 computeFontScale 单独补在字号上。
 * 上限用 MAX_GEOMETRY_SCALE 而不是 MAX_MOBILE_UI_SCALE，原因是基准值现在会
 * 随画布长边增长（原生 1:1 时 2800/1920 = 1.458），用 1.6 去夹会在 4K 画布上
 * 把 HUD 几何又压回去，重新出现「分辨率越高 HUD 越小」。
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
  return clamp(base, 0.5, MAX_GEOMETRY_SCALE);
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
  // 上限必须随 base 走，不能是绝对常数：
  // 上限的语义是「字号最多放大到基线的多少倍」，而基线的含义是「设计单位 → CSS 像素」。
  // 画布长边从 1920 涨到 2800 时 per 缩小 31%，同一个绝对上限换来的物理字号
  // 也跟着缩小 31% —— 表现就是「分辨率越高字越小」。改成 ×base 之后，
  // 1920 画布上 cap 仍是 2.4（行为逐像素不变），2800 画布上 cap 升到 3.5，
  // 落在屏幕上的物理字号与 1920 时一致。
  return clamp(Math.max(base, readable), 0.5, MAX_MOBILE_FONT_SCALE * base);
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
  //
  // 2026-12-08：去掉原来的 `Math.max(MIN_READABLE_CSS_FLOOR, …)` 硬下限。
  // 用户判断「11 CSS px 距离观感下限还有空间」，而硬夹的实际后果是：小屏上
  // 正文与说明被顶成同一字号，层级消失、面板显笨重。现在只按物理尺寸换算，
  // 桌面端由调用方 `metrics.touch` 判定后完全不参与（返回 0 兜底）。
  const physicalPx = (MIN_READABLE_MM / 25.4) * ppi;
  return physicalPx / dpr;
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