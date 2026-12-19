import { describe, expect, it } from 'vitest';
import { pacingHeatRise } from '../src/game/data/balance';
import { P } from '../src/config/params';
import { composeTempStateLabel } from '../src/ui/hudSnapshot';

const PAR = P.temperature.pacingParSec;
const MAX = P.temperature.pacingMaxRise;
const MIN = P.temperature.pacingMinRise;

describe('清房推进升温披露', () => {
  describe('pacingHeatRise 纯函数', () => {
    it('快清（elapsed 接近 0）→ 接近 maxRise 10°', () => {
      expect(pacingHeatRise(0)).toBeCloseTo(MAX, 5);
      expect(pacingHeatRise(1)).toBeCloseTo(MAX, 1);
    });

    it('慢清（elapsed 远超 par×2）→ 收敛到 minRise 2°', () => {
      expect(pacingHeatRise(PAR * 2)).toBeCloseTo(MIN, 1);
      expect(pacingHeatRise(PAR * 10)).toBe(MIN);
    });

    it('中间值单调递减：elapsed 越大升温越小', () => {
      const a = pacingHeatRise(0);
      const b = pacingHeatRise(PAR);
      const c = pacingHeatRise(PAR * 3);
      expect(a).toBeGreaterThan(b);
      expect(b).toBeGreaterThan(c);
    });

    it('ratio 钳制边界：0 与 3 都落在极值上', () => {
      // ratio=0（elapsed=0）→ t=1 → maxRise
      expect(pacingHeatRise(0)).toBeCloseTo(MAX, 5);
      // ratio=3（elapsed=par×3）→ t=0 → minRise
      expect(pacingHeatRise(PAR * 3)).toBeCloseTo(MIN, 5);
    });

    it('负数与超长耗时都不越界', () => {
      expect(pacingHeatRise(-100)).toBe(MAX);
      expect(pacingHeatRise(1e9)).toBe(MIN);
    });

    it('par 秒的升温 = min + (max-min)×2/3（t=2/3，与原公式一致）', () => {
      // ratio=1 → t = 1 - (1-0.5)/1.5 = 2/3
      const expected = MIN + (MAX - MIN) * (2 / 3);
      expect(pacingHeatRise(PAR)).toBeCloseTo(expected, 5);
    });
  });

  describe('composeTempStateLabel 标签合成', () => {
    it('无熔毁、有升温 → 基础标签后追加 +N°', () => {
      expect(composeTempStateLabel('过热', null, '+6°')).toBe('过热 +6°');
    });

    it('有熔毁文本 → 只显示熔毁，不叠加 +N°（互斥优先）', () => {
      expect(composeTempStateLabel('临界', '临界 4.2s', '+6°')).toBe('临界 4.2s');
    });

    it('无熔毁、无升温 → 仅基础标签', () => {
      expect(composeTempStateLabel('稳定', null, null)).toBe('稳定');
    });

    it('有熔毁、无升温 → 只显示熔毁', () => {
      expect(composeTempStateLabel('临界', '临界 9.0s', null)).toBe('临界 9.0s');
    });

    it('升温取整显示：整数 N 不带小数', () => {
      // 7.4 → +7°，8.6 → +9°（四舍五入取整）
      expect(composeTempStateLabel('过热', null, `+${Math.round(7.4)}°`)).toBe('过热 +7°');
      expect(composeTempStateLabel('过热', null, `+${Math.round(8.6)}°`)).toBe('过热 +9°');
    });
  });

  describe('披露过期清除语义', () => {
    it('pacingRiseToShow=null 时合成结果不残留 +N°', () => {
      expect(composeTempStateLabel('过热', null, null)).toBe('过热');
      expect(composeTempStateLabel('过热', null, '')).toBe('过热 ');
    });
  });
});
