import { describe, expect, it, vi } from 'vitest';
import { gears } from '../src/game/data/gear';
import { GEAR_TUBES, moveGearField, type GearField } from '../src/game/visual/gearDropField';

describe('装备掉落光场', () => {
  it('每件可掉落装备有独立的外形与内层回路，不能退回槽位图标', () => {
    expect(Object.keys(GEAR_TUBES).sort()).toEqual(gears.map(g => g.id).sort());
    for (const layer of [0, 1]) {
      const paths = gears.map(g => GEAR_TUBES[g.id][layer]);
      expect(new Set(paths).size).toBe(gears.length);
      expect(paths.every(d => d.startsWith('M'))).toBe(true);
    }
  });

  it('磁吸时三层同移，不回写逻辑坐标；光柱与地面脚印锚定落点', () => {
    const image = () => ({setPosition:vi.fn().mockReturnThis(),setScale:vi.fn(),setAlpha:vi.fn()});
    const icon = image(), halo = image(), beam = image();
    const drop = {x:300,y:400,icon,halo,beam,born:0,pulseMs:1100};
    for(const now of [0,500,1000]) {
      drop.x += 10;
      const {x,y} = drop;
      moveGearField(drop as unknown as GearField,now);
      expect(halo.setPosition).toHaveBeenLastCalledWith(x,y);
      expect(beam.setPosition).toHaveBeenLastCalledWith(x,y);
      expect(icon.setPosition.mock.lastCall?.[0]).toBe(x);
      expect(icon.setPosition.mock.lastCall?.[1]).toBeLessThan(y);
      expect([drop.x, drop.y]).toEqual([x,y]);
    }
  });
});
