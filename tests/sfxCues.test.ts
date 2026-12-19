import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CAST_RAMP, SFX_CUES, SFX_CUE_IDS, SFX_VOLUME_TIERS, castRampVolume, resolveSfxCue, type SfxCue } from '../src/game/audio/SfxCues';
import { SFX_TABLE } from '../src/game/data/sfx';

/**
 * 音效调用配置（cue 表）的守卫。
 *
 * 改造前 78 个调用点各写各的音量：同一条 `panel-open` 有 0.55 / 0.6 / 0.7 / 0.8
 * 和「不写」五种写法。这些断言锁住「调用点只说语义、音量只有一个来源」：
 *
 *  1. 调用点用的 cue 必须在表里（写错 id 会静默丢音，必须红灯）；
 *  2. cue 指向的事件必须在资产清单里（否则解析不到 soundId）；
 *  3. 调用点不许再出现数字音量（回退即红灯）；
 *  4. 档位必须单调递增且在 (0,1]，且 cue 的音量只能来自档位。
 */
const ROOT = resolve(__dirname, '..');
/** 统一成宽松类型：字面量类型里缺 delayMs 的成员会让遍历取字段报错。 */
const CUES = SFX_CUES as Readonly<Record<string, SfxCue>>;
const CALL_SITE_FILES = [
  'src/game/scenes/GameScene.ts',
  'src/game/scenes/UIScene.ts',
  'src/game/scenes/LobbyScene.ts',
  'src/ui/Menu.ts',
  'src/ui/SaveWarning.ts',
  'src/ui/uiSound.ts'
];

const sourceOf = (f: string): string => readFileSync(resolve(ROOT, f), 'utf8');
/** 去掉注释再扫：文档里写着 `uiSfx('...')` 的示例不该算成调用点。 */
const codeOf = (f: string): string =>
  sourceOf(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** 调用点出现的 cue id（含三元写法里的两个分支）。 */
function usedCueIds(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const file of CALL_SITE_FILES) {
    const src = codeOf(file);
    for (const m of src.matchAll(/(?:playSfx|uiSfx)\(\s*'([^']+)'/g)) {
      out.set(m[1], [...(out.get(m[1]) ?? []), file]);
    }
    for (const m of src.matchAll(/(?:playSfx|uiSfx)\(\s*[^,']*\?\s*'([^']+)'\s*:\s*'([^']+)'/g)) {
      out.set(m[1], [...(out.get(m[1]) ?? []), file]);
      out.set(m[2], [...(out.get(m[2]) ?? []), file]);
    }
  }
  return out;
}

describe('音效调用配置（cue 表）', () => {
  it('调用点使用的每个 cue 都在表里定义', () => {
    const unknown = [...usedCueIds().entries()]
      .filter(([id]) => !(id in SFX_CUES))
      .map(([id, files]) => `${id}（${files[0]}）`);
    expect(unknown, `未定义的 cue（会静默丢音）：${unknown.join(', ')}`).toEqual([]);
  });

  it('每个 cue 的事件都在资产清单里声明', () => {
    const declared = new Set(SFX_TABLE.map((d) => d.key));
    const broken = Object.entries(SFX_CUES)
      .filter(([, cue]) => !declared.has(cue.event))
      .map(([id, cue]) => `${id} → ${cue.event}`);
    expect(broken, `cue 指向未声明事件：${broken.join(', ')}`).toEqual([]);
  });

  it('调用点不再出现数字音量（音量只能来自档位）', () => {
    const offenders: string[] = [];
    for (const file of CALL_SITE_FILES) {
      const src = codeOf(file);
      for (const m of src.matchAll(/(?:playSfx|uiSfx)\(\s*'[^']+'\s*,\s*([\d.]+)/g)) {
        offenders.push(`${file}: ${m[0]}`);
      }
    }
    expect(offenders, `仍写死音量：\n  ${offenders.join('\n  ')}`).toEqual([]);
  });

  it('档位单调递增、落在 (0,1]，且 cue 音量等于其档位值', () => {
    const order = ['hover', 'quiet', 'ui', 'cue', 'normal', 'critical'] as const;
    for (let i = 1; i < order.length; i += 1) {
      expect(
        SFX_VOLUME_TIERS[order[i]],
        `${order[i]} 应大于 ${order[i - 1]}`
      ).toBeGreaterThan(SFX_VOLUME_TIERS[order[i - 1]]);
    }
    for (const tier of order) {
      expect(SFX_VOLUME_TIERS[tier]).toBeGreaterThan(0);
      expect(SFX_VOLUME_TIERS[tier]).toBeLessThanOrEqual(1);
    }
    for (const id of SFX_CUE_IDS) {
      const r = resolveSfxCue(id);
      expect(r, `${id} 解析失败`).not.toBeNull();
      expect(r!.volume).toBe(SFX_VOLUME_TIERS[CUES[id].tier]);
    }
  });

  it('未知 cue 返回 null（交由调用方走诊断，不静默播放）', () => {
    expect(resolveSfxCue('nope-not-a-cue')).toBeNull();
  });

  it('渐强端点合法，并且 t 越界会被夹住', () => {
    expect(CAST_RAMP.from).toBeGreaterThan(0);
    expect(CAST_RAMP.to).toBeGreaterThan(CAST_RAMP.from);
    expect(CAST_RAMP.to).toBeLessThanOrEqual(1);
    expect(castRampVolume(0)).toBe(CAST_RAMP.from);
    expect(castRampVolume(1)).toBe(CAST_RAMP.to);
    expect(castRampVolume(-5)).toBe(CAST_RAMP.from);
    expect(castRampVolume(9)).toBe(CAST_RAMP.to);
    expect(castRampVolume(Number.NaN)).toBe(CAST_RAMP.from);
  });

  it('延时节拍写在配置里，不在调用点用 setTimeout(…160)', () => {
    // 升级余韵：160ms 是「先听到合成、再听到升级」的节奏，属于配置不是逻辑
    expect(SFX_CUES['upgrade-afterglow'].delayMs).toBe(160);
    const delayed = Object.entries(CUES).filter(([, c]) => (c.delayMs ?? 0) > 0);
    expect(delayed.length, '应当只有极少数 cue 带延迟').toBeLessThanOrEqual(2);
  });
});
