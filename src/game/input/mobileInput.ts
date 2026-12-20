export interface MobileInputState {
  /** 触屏控件是否已激活（出现过触摸即激活）。 */
  active: boolean;
  /** 虚拟摇杆方向，范围 -1..1，已归一化。 */
  moveX: number;
  moveY: number;
  /** 攻击按钮按住蓄力；松开沿单独锁存，帧间轻点也能读到。 */
  attackHeld: boolean;
  attackReleased: boolean;
  /** 单次动作队列，由场景消费后复位。 */
  dashQueued: boolean;
  modeQueued: boolean;
  interactQueued: boolean;
  weaponSwitchQueued: boolean;
}

let held = false;
export const mobileInput: MobileInputState = {
  active: false,
  moveX: 0,
  moveY: 0,
  get attackHeld() { return held; },
  set attackHeld(value: boolean) {
    if (held && !value) this.attackReleased = true;
    held = value;
  },
  attackReleased: false,
  dashQueued: false,
  modeQueued: false,
  interactQueued: false,
  weaponSwitchQueued: false
};

export function resetQueuedActions(): void {
  mobileInput.attackReleased = false;
  mobileInput.dashQueued = false;
  mobileInput.modeQueued = false;
  mobileInput.interactQueued = false;
  mobileInput.weaponSwitchQueued = false;
}

/**
 * 把共享触屏状态整体中立化（#101）。
 *
 * UIScene 随场景切换/resize 关闭后，新场景（Lobby/Game）仍直接消费同一个
 * mobileInput：不清 active/moveX/moveY/attackHeld 会让角色继续按旧方向移动、
 * 持续攻击；不清单次动作队列会补发上一场景的旧 dash/mode/interact/武器切换。
 */
export function resetMobileInput(): void {
  mobileInput.active = false;
  mobileInput.moveX = 0;
  mobileInput.moveY = 0;
  mobileInput.attackHeld = false;
  resetQueuedActions();
}
