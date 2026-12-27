import { describe, expect, it, vi } from 'vitest';
import { beamOptics, drawFocus, drawShell, drawSweep } from '../src/game/visual/weaponField';

const pen = () => {
  const chain = () => vi.fn().mockReturnThis();
  return { clear: chain(), lineStyle: chain(), beginPath: chain(), arc: chain(), strokePath: chain(),
    lineBetween: chain(), fillStyle: chain(), fillCircle: chain(), closePath: chain(), fillPath: chain(), strokeEllipse: chain() };
};
type Pen = Parameters<typeof drawSweep>[0];

describe('武器光场', () => {
  it('旋转超过 π 仍只向前扫掠，不会在跨线时绕回另一侧', () => {
    const g = pen();
    drawSweep(g as unknown as Pen, 180, 2*Math.PI, .56, 0xff8a4c, true);
    expect(g.arc).toHaveBeenCalled();
    for (const [, , , a, b] of g.arc.mock.calls) expect(Math.abs(a - b)).toBeLessThan(.5);
    const [x, y] = g.fillCircle.mock.calls[0];
    expect(Math.hypot(x, y)).toBeCloseTo(180);
    expect(x).toBeLessThan(0); expect(y).toBeLessThan(0);
  });

  it('聚焦轨迹区分近战与远程，保留模式针尖', () => {
    for (const melee of [true, false]) {
      const g = pen();
      drawFocus(g as unknown as Pen, 118, melee, 0xfde047);
      expect(g.strokeEllipse).toHaveBeenCalledTimes(melee ? 0 : 3);
      expect(g.lineStyle).toHaveBeenLastCalledWith(1.5, 0xfde047, .95);
    }
  });

  it('跟踪弹沿速度反向拉轨，前端仍是命中坐标且不挤占敌弹预算', () => {
    const b = {disc:vi.fn(),ring:vi.fn(),rectFill:vi.fn()};
    drawShell(b,{x:10,y:20,vx:0,vy:720,r:5,primary:true,color:0xff8a4c},0);
    expect(b.disc.mock.calls.length+b.ring.mock.calls.length+b.rectFill.mock.calls.length).toBe(5);
    expect(b.ring.mock.calls[0].slice(0,2)).toEqual([10,20]);
    const [x,y,half, ,angle] = b.rectFill.mock.calls[0];
    expect(x).toBeCloseTo(10); expect(y+half).toBeCloseTo(20); expect(angle).toBeCloseTo(Math.PI/2);
  });

  it('激光外轨按实际判定扩张，脉冲沿轴移动且不越过射程', () => {
    const shapes: {x: number; y:number; width:number}[] = [];
    const scene = {add:{rectangle:(x:number,y:number,width:number)=>({x,y,width,setOrigin(){return this},setDisplaySize:vi.fn()})}};
    const grow = beamOptics(scene as unknown as Parameters<typeof beamOptics>[0],
      {add:(items:typeof shapes)=>shapes.push(...items)} as unknown as Parameters<typeof beamOptics>[1],2400,0xfde047);
    grow(0,2);
    expect(shapes[3].y).toBe(6); expect(shapes[4].y).toBe(-6);
    const start = shapes[6].x;
    grow(1,2);
    expect(shapes[3].y).toBe(50); expect(shapes[4].y).toBe(-50);
    expect(shapes[6].x).toBeGreaterThan(start);
    for(const s of shapes.slice(6)) expect(s.x+s.width).toBeLessThanOrEqual(2400);
  });
});
