/**
 * 动效系统（唯一来源）
 *
 * 问题（用户 m07910 第 3 条）：「解耦各处动画，让所有动画分类并统一，
 * 不要一个面板一个动画」。改之前 `index.html` 里有 23 个 `@keyframes`，
 * 其中十来个是同一件事的十种写法：`panel-in` / `panel-out` / `lab-reveal` /
 * `cr-panel-in` / `cr-panel-out` / `card-in` / `cr-card-in` / `report-in` /
 * `upgrade-title-in` / `status-overlay-in` / `status-col-in` / `status-boon-in`
 * / `overlay-fade-out` / `cr-overlay-in` / `relic-select` / `dye-node-pop` …
 * 每个面板各起一个名字、各挑一条 cubic-bezier、各写一个时长，于是
 * 「面板 A 淡入 220ms、面板 B 淡入 340ms、结算 420ms」，观感不统一，
 * 而且时长散落在 CSS 与 TS 两处，改一次节拍要翻十几个地方。
 *
 * ## 分类（只有五类）
 * - `fade` 纯透明度。用于遮罩底、整屏 scrim、不需要交代方向的东西。
 * - `rise` 透明度 + 竖直位移。用于**有版面重量的容器**：面板、读数列、列表行。
 * - `pop` 透明度 + 缩放。用于**独立的小块**：卡片、对话框、芯片、结果条。
 * - `press` 极短的确认脉冲（只有亮度/缩放一下，不位移）。用于选中态反馈。
 * - `toast` 一次性提示：进场 → 停留 → 离场，三段写在一个 keyframe 里。
 *
 * 方向只有进出两个：`in` / `out`。时长一律取四个令牌之一
 * （`press 120 / exit 180 / enter 260 / page 420`），不允许再出现
 * `.32s`、`.34s`、`.42s` 这种一次性时长。
 *
 * ## 用法
 * CSS 侧只声明 `animation`，类名由这里给出：`cr-in-rise` / `cr-out-pop` …
 * JS 侧不要自己 `setTimeout(450)` 猜动画长度，用 `playOut()` 等 `animationend`。
 *
 * 静态入场（面板刚 `hidden` 去掉就自动播的那一段）仍写在 CSS 里，
 * 因为那不需要 JS 参与；这里只负责**需要知道动画何时结束**的场合。
 */

/** 时长令牌（与 index.html 的 `--cr-d-*` 一一对应，改动必须同步两处）。 */
export const MOTION = {
  /** 选中/按下反馈 */
  press: 120,
  /** 退场 */
  exit: 180,
  /** 入场 */
  enter: 260,
  /** 跨屏（整页 / 场景切换） */
  page: 420,
  /** toast 停留（进场→停留→离场一条 keyframe） */
  toast: 1000
} as const;

/**
 * 场景过渡（战斗 → 大厅）的唯一口径（用户 m07910 第 2 条「回大厅过渡突兀」）。
 *
 * 之前 GameScene 里死亡与撤离各写一份 `fadeOut(900, 10, 14, 26)`，而
 * LobbyScene 入场是 `fadeIn(1000, 7, 21, 34)` —— 淡出偏紫、淡入偏青蓝，
 * 两端颜色对不上，黑幕两侧读作「跳」而不是「过」；时长也各自硬编码。
 * 现在两端共用同一组参数：淡出略短于淡入（黑幕一落，场景已切换，
 * 大厅用更长的淡入把「回到基地」的感觉拉出来），HUD 在黑幕完全盖住后
 * 才被 stop，玩家瞬移与相机落位都发生在全黑帧内，不会被人眼捕捉。
 */
export const SCENE_TRANSITION = {
  /** 战斗场景淡出 */
  out: 520,
  /** 大厅淡入（LobbyScene.create 的非揭幕路径） */
  in: 760,
  /** 共用颜色（与 LobbyScene 原fadeIn 同源的深蓝） */
  color: { r: 7, g: 21, b: 34 }
} as const;

export type MotionFamily = 'fade' | 'rise' | 'pop' | 'toast';

const IN_CLASS: Record<MotionFamily, string> = {
  fade: 'cr-in-fade',
  rise: 'cr-in-rise',
  pop: 'cr-in-pop',
  toast: 'cr-in-toast'
};

const OUT_CLASS: Record<MotionFamily, string> = {
  fade: 'cr-out-fade',
  rise: 'cr-out-rise',
  pop: 'cr-out-pop',
  toast: 'cr-out-toast'
};

const ALL_CLASSES = [...Object.values(IN_CLASS), ...Object.values(OUT_CLASS), 'cr-press'];

/**
 * 动画期间临时提升为合成层。
 *
 * `will-change: opacity, transform` 让浏览器在动画开始**之前**就建好图层，
 * 避免首帧现场提层（那一下正是「点下去先愣一下」的另一半原因，预热解决的是解析与
 * 磨砂初始化，提层由这里解决）。
 *
 * 为什么必须「结束就撤」而不是常驻：常驻 will-change 会把元素永久钉在一个合成层上，
 * 面板/遮罩十几个叠起来就是白占显存 + 层预算，真机上反而更容易掉帧。
 * 所以这里的口径是：**动画要跑 → 提升；动画结束或超时 → 撤销**。
 */
const WILL_CHANGE_VALUE = 'opacity, transform';

/** 记住提升前的原值：调用方（或别的模块）自己写的 will-change 必须还原，不能被我们抹掉。 */
const WILL_CHANGE_ORIGINAL = new WeakMap<HTMLElement, string>();

function promote(el: HTMLElement | null | undefined): void {
  if (!el?.style) return;
  try {
    if (!WILL_CHANGE_ORIGINAL.has(el)) WILL_CHANGE_ORIGINAL.set(el, el.style.willChange ?? '');
    el.style.willChange = WILL_CHANGE_VALUE;
  } catch {
    /* 测试桩的 style 可能是只读对象：忽略即可，不影响动画本身 */
  }
}

function demote(el: HTMLElement | null | undefined): void {
  if (!el?.style) return;
  try {
    if (!WILL_CHANGE_ORIGINAL.has(el)) return; // 不是我们提升的，别动
    const prev = WILL_CHANGE_ORIGINAL.get(el) ?? '';
    WILL_CHANGE_ORIGINAL.delete(el);
    el.style.willChange = prev;
  } catch {
    /* 同上 */
  }
}

/** 动画结束（或超时兜底）后撤销提升。超时与 playOut 同一口径：时长 + 120ms。 */
function demoteAfter(el: HTMLElement, ms: number): void {
  let done = false;
  const onEnd = (ev: Event): void => {
    if ((ev as AnimationEvent).target !== el) return;
    finish();
  };
  const finish = (): void => {
    if (done) return;
    done = true;
    el.removeEventListener?.('animationend', onEnd);
    el.removeEventListener?.('animationcancel', onEnd);
    clearTimeout(timer);
    demote(el);
  };
  el.addEventListener?.('animationend', onEnd);
  el.addEventListener?.('animationcancel', onEnd);
  const timer = setTimeout(finish, Math.max(0, ms) + 120);
  // Node 里跑测试时别让定时器吊住进程
  (timer as unknown as { unref?: () => void }).unref?.();
}

/** 某族某方向的标称时长（ms），用来做兜底超时。 */
export function motionMs(family: MotionFamily, dir: 'in' | 'out'): number {
  if (family === 'toast') return dir === 'in' ? MOTION.page : MOTION.exit;
  return dir === 'in' ? MOTION.enter : MOTION.exit;
}

/** 清掉本模块加过的动画类，避免上一次的方向残留。 */
export function clearMotion(el: HTMLElement): void {
  el.classList.remove(...ALL_CLASSES);
}

/**
 * 播一次入场动画。重复调用会重播（先摘类、强制回流、再挂类）。
 * `stagger` 给列表项用：第 n 项延后 n × stagger 毫秒，仍然只有四档时长。
 */
export function playIn(el: HTMLElement, family: MotionFamily = 'rise', stagger = 0): void {
  clearMotion(el);
  promote(el);
  demoteAfter(el, motionMs(family, 'in') + Math.max(0, stagger));
  if (stagger > 0) {
    el.style.animationDelay = `${Math.round(stagger)}ms`;
  } else {
    el.style.removeProperty('animation-delay');
  }
  // 强制回流：同一帧内「摘类 + 挂类」浏览器不会重播动画
  void el.offsetWidth;
  el.classList.add(IN_CLASS[family]);
}

/**
 * 播一次退场动画，动画结束（或超时）后 resolve。
 *
 * 超时兜底是必要的：元素在 `display:none` 的祖先里时动画根本不会跑，
 * `animationend` 永远不来，调用方就会卡在「等动画结束才收起」这一步
 * （祝福面板关不掉那次事故就是这个形状）。
 */
export function playOut(el: HTMLElement, family: MotionFamily = 'rise'): Promise<void> {
  return new Promise((resolve) => {
    clearMotion(el);
    promote(el);
    void el.offsetWidth;
    const ms = motionMs(family, 'out');
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      el.removeEventListener('animationend', onEnd);
      el.removeEventListener('animationcancel', onEnd);
      window.clearTimeout(timer);
      demote(el);
      resolve();
    };
    const onEnd = (ev: AnimationEvent): void => {
      if (ev.target !== el) return;
      finish();
    };
    el.addEventListener('animationend', onEnd);
    el.addEventListener('animationcancel', onEnd);
    const timer = window.setTimeout(finish, ms + 120);
    el.classList.add(OUT_CLASS[family]);
  });
}

/**
 * 重播元素上**静态 CSS** 声明的动画（不是 cr-in-* 类，而是 `.status-panel` 这类
 * 写在样式表里的 `animation: cr-pop-in ...`）。
 *
 * 为什么必须单独有这个函数：CSS 动画只在元素「进入渲染树」那一刻起播一次。
 * 内层面板（`.status-panel` / `.report-panel`）是 index.html 里的静态节点，
 * 外层遮罩靠 `display: none ↔ flex` 开关——Chromium 只在**元素自身** display
 * 变化时重播动画，祖先 display 变化不算，所以第二次以后的打开只剩外层淡入，
 * 内层面板直接以终态出现（用户 2026-11-29「状态面板打开仍有概率无过渡动画」）。
 * 这里把内联 animation 摘掉、强制回流、再清空内联值：样式表里的声明重新生效，
 * 动画从 0% 重新跑一遍。
 */
/**
 * CSS 关键帧的 JS 副本：仅用于「浏览器跳过了动画」时的 WAAPI 兜底补播。
 *
 * 背景（用户 2026-12-11）：JS 触发的动画偶尔会直接跳到终态——浏览器的同名词
 * 动画「已结束」状态会吞掉重播。前面已经用「animation:none → 强制回流 → 还原」
 * 处理了绝大多数情况，但仍有内核/时序组合会漏；这时用 `element.animate()`
 * 显式播一次，语义上是「无论如何都要有这一段过渡」。
 */
const WAAPI_FALLBACK: Record<string, Keyframe[]> = {
  'cr-rise-in': [
    { opacity: 0, translate: '0 10px' },
    { opacity: 1, translate: '0 0' }
  ],
  'cr-fade-in': [{ opacity: 0 }, { opacity: 1 }],
  'cr-pop-in': [
    { opacity: 0, scale: '0.96' },
    { opacity: 1, scale: '1' }
  ]
};

/** 元素上没有任何动画在跑时，用 WAAPI 按同名关键帧补播一次。 */
function ensureAnimationRunning(el: HTMLElement): void {
  if (typeof el.getAnimations !== 'function' || typeof el.animate !== 'function') return;
  try {
    if (el.getAnimations().length > 0) return;
  } catch {
    return;
  }
  let name = '';
  try {
    name = getComputedStyle(el).animationName.split(',')[0]?.trim() ?? '';
  } catch {
    return;
  }
  const frames = WAAPI_FALLBACK[name];
  if (!frames) return;
  try {
    el.animate(frames, { duration: MOTION.page, easing: 'ease-out', fill: 'both' });
  } catch {
    /* WAAPI 不可用时保持「无动画」的降级行为 */
  }
}

export function restartAnimation(el: HTMLElement | null | undefined): void {
  // 最小 DOM 桩（部分测试只给 classList/setAttribute）没有 style：跳过即可
  if (!el?.style) return;
  const prev = el.style.animation;
  promote(el);
  demoteAfter(el, MOTION.page);
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = prev;
  // 兜底：强制回流后被内核跳过时，显式用 WAAPI 播一次（避免「有时无动画」）
  ensureAnimationRunning(el);
}

/**
 * 重启 root 及其后代里所有「样式表静态动画」（`animation-name` 不是 none 的元素）。
 *
 * 为什么必须遍历子树而不是只重启 root：入场动画写在样式表里的元素不止面板本身，
 * 还有 `#upgrade-title`（cr-rise-in）、`.upgrade-card`（cr-pop-in）、
 * `.status-col`（cr-rise-in）这些子节点。祖先 `display` 开关**不会**让后代的
 * 动画重播，而调用点如果按选择器逐个点名，就会漏（历史上就漏过：升级面板重启的是
 * `.event-panel`，可那个遮罩里根本没有这个类）。
 *
 * 返回重启的元素个数，便于测试与诊断。
 */
export function restartStaticAnimations(root: HTMLElement | null | undefined): number {
  if (!root) return 0;
  let n = 0;
  const hasComputedStyle = typeof getComputedStyle === 'function';
  const visit = (el: HTMLElement): void => {
    if (!el?.style) return; // 最小 DOM 桩没有 style，跳过
    // 测试环境的 DOM 桩没有 getComputedStyle：退化成「只重启 root」，不抛错
    if (hasComputedStyle) {
      const name = getComputedStyle(el).animationName;
      if (!name || name === 'none') return;
    } else if (el !== root) {
      return;
    }
    restartAnimation(el);
    n += 1;
  };
  visit(root);
  const all = typeof root.querySelectorAll === 'function' ? root.querySelectorAll<HTMLElement>('*') : [];
  for (const el of all) visit(el);
  return n;
}

/** 选中确认脉冲（不位移，只闪一下）。 */
export function playPress(el: HTMLElement): void {
  el.classList.remove('cr-press');
  promote(el);
  demoteAfter(el, MOTION.press);
  void el.offsetWidth;
  el.classList.add('cr-press');
  window.setTimeout(() => el.classList.remove('cr-press'), MOTION.press + 40);
}

/**
 * 列表错峰入场：给每个子元素挂 `cr-in-*`，第 i 项延后 i × step 毫秒。
 * 上限 6 档 —— 再往后玩家已经在等了。
 */
export function playInList(
  els: ArrayLike<HTMLElement>,
  family: MotionFamily = 'pop',
  step = 60
): void {
  const max = Math.min(els.length, 6);
  for (let i = 0; i < els.length; i++) {
    const el = els[i];
    playIn(el, family, i < max ? i * step : max * step);
  }
}
