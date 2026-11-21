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
    void el.offsetWidth;
    const ms = motionMs(family, 'out');
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      el.removeEventListener('animationend', onEnd);
      el.removeEventListener('animationcancel', onEnd);
      window.clearTimeout(timer);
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

/** 选中确认脉冲（不位移，只闪一下）。 */
export function playPress(el: HTMLElement): void {
  el.classList.remove('cr-press');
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
