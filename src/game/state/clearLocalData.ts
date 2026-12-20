import { storageClear } from './storage';

/**
 * 本项目所有 localStorage 键的公共前缀。
 *
 * 设置项（`critical-reaction-setting-*`）、画质档（`critical-reaction-visual-quality`）
 * 与诊断开关（`critical-reaction-diag`）都以此开头——「清除数据」按这个前缀整组清掉，
 * 不碰同源其他应用/页面的键。
 */
export const LOCAL_DATA_KEY_PREFIX = 'critical-reaction';

export interface ClearLocalDataResult {
  ok: boolean;
  error?: Error;
}

/** 收集 localStorage 中属于本游戏的键（前缀匹配）。先收集再删，避免边遍历边删漏键。 */
export function collectLocalDataKeys(storage: Pick<Storage, 'length' | 'key'>): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(LOCAL_DATA_KEY_PREFIX)) keys.push(key);
    }
  } catch { /* 存储不可用：没有可收的键 */ }
  return keys;
}

/**
 * 清除全部本地数据（调试模式「清除数据」）：
 *  - IndexedDB 里的游戏存档（`storageClear` 清空 kv 仓库：样本/遗物/武器/装备/教程标记）
 *  - localStorage 里的设置项、画质档与诊断开关（`critical-reaction*` 前缀）
 *
 * 两处独立清除：任一处失败也继续清另一处，并汇总为 `ok = false` 交给 UI 提示；
 * `ok = true` 时调用方应整页重载，让内存里的档案与设置一并回到全新初始状态。
 */
export async function clearAllLocalData(): Promise<ClearLocalDataResult> {
  const errors: Error[] = [];
  try {
    await storageClear();
  } catch (err) {
    errors.push(err instanceof Error ? err : new Error(String(err)));
  }
  try {
    const storage = window.localStorage;
    for (const key of collectLocalDataKeys(storage)) storage.removeItem(key);
  } catch (err) {
    errors.push(err instanceof Error ? err : new Error(String(err)));
  }
  if (errors.length > 0) return { ok: false, error: errors[0] };
  return { ok: true };
}
