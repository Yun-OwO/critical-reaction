import { describe, expect, it } from 'vitest';
import type Phaser from 'phaser';
import {
  DISC_CONTENT_R,
  DISC_FRAME_PX,
  MemberSprite,
  WorldLayer,
  WL_TEX,
  type SpriteGPULayerLike,
  type WorldBandSpec
} from '../src/game/fx/WorldLayer';

/**
 * 渲染重构 M1（路线 B：掉落物 + 击杀残渣进 SpriteGPULayer 成员位）的行为测试。
 *
 * 这些测试**执行实现本身**：WorldLayer 用记录型假层跑真实的 spawn/flush/clear
 * 路径，断言「槽位写入顺序 = depth → y → 创建序」「尾部清零」「FIFO 逐出」
 * 「displaySize 换算」——不在测试里重排一遍公式，否则源码回归一条都抓不到。
 */

class FakeLayer implements SpriteGPULayerLike {
  public depth = -999;
  public blend = -999;
  public addCount = 0;
  public edits: Array<{ index: number; member: Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member> }> = [];
  public destroyed = false;

  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }

  public setBlendMode(b: Phaser.BlendModes): this {
    this.blend = b;
    return this;
  }

  public addMember(_m: Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member>): this {
    this.addCount += 1;
    return this;
  }

  public editMember(index: number, member: Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member>): this {
    // 浅拷贝：scratch 成员对象会被复用，必须定格写入瞬间的值
    this.edits.push({ index, member: { ...member } });
    return this;
  }

  public destroy(): void {
    this.destroyed = true;
  }

  /** 最后一次写到 index 槽的数据（槽位的当前状态）。 */
  public slot(index: number): Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member> {
    const hit = [...this.edits].reverse().find((e) => e.index === index);
    return hit ? hit.member : {};
  }
}

/** 最小事件桩：只实现 WorldLayer 用到的 on/once/off/emit，flush 挂钩可手动触发。 */
function makeFakeScene(): { scene: Phaser.Scene; emit(event: string): void } {
  const listeners = new Map<string, Array<() => void>>();
  const events = {
    on: (e: string, fn: () => void) => {
      const list = listeners.get(e) ?? [];
      list.push(fn);
      listeners.set(e, list);
    },
    once: (e: string, fn: () => void) => events.on(e, fn),
    off: (e: string, fn: () => void) => {
      const list = listeners.get(e) ?? [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
    emit: (e: string) => {
      for (const fn of listeners.get(e) ?? []) fn();
    }
  };
  return { scene: { events } as unknown as Phaser.Scene, emit: events.emit };
}

/** Phaser.BlendModes 的运行时数值（node 测试不引 phaser 运行时；与 dist 常量表一致）。 */
const BLEND_NORMAL = 0 as unknown as Phaser.BlendModes;
const BLEND_ADD = 1 as unknown as Phaser.BlendModes;

const SPECS: WorldBandSpec[] = [
  { key: 'ground', depth: 12, blend: BLEND_NORMAL, capacity: 8 },
  { key: 'drops', depth: 0, blend: BLEND_ADD, capacity: 8 }
];

function setup() {
  const layers = new Map<string, FakeLayer>();
  const { scene, emit } = makeFakeScene();
  const world = new WorldLayer(scene, SPECS, (spec) => {
    const layer = new FakeLayer();
    layers.set(spec.key, layer);
    return layer;
  });
  return { world, layers, emit, ground: () => layers.get('ground') as FakeLayer, drops: () => layers.get('drops') as FakeLayer };
}

describe('WorldBand 带的落地', () => {
  it('带按规格设置深度/混合模式，成员槽一次铺满（之后只 editMember）', () => {
    const { ground, drops } = setup();
    expect(ground().depth).toBe(12);
    expect(ground().blend).toBe(BLEND_NORMAL);
    expect(drops().depth).toBe(0);
    expect(drops().blend).toBe(BLEND_ADD);
    expect(ground().addCount).toBe(8);
    expect(drops().addCount).toBe(8);
  });
});

describe('MemberSprite 访问器（tween 直写属性的契约）', () => {
  it('angle 以度读写、内部存弧度；scale 等比读写', () => {
    const s = new MemberSprite(WL_TEX.disc, 64, 64);
    s.setAngle(90);
    expect(s.rotation).toBeCloseTo(Math.PI / 2, 10);
    expect(s.angle).toBeCloseTo(90, 10);
    s.rotation = Math.PI;
    expect(s.angle).toBeCloseTo(180, 10);
    s.setScale(1.5);
    expect(s.scaleX).toBe(1.5);
    expect(s.scaleY).toBe(1.5);
    s.scale = 0.5;
    expect(s.scaleX).toBe(0.5);
    expect(s.scaleY).toBe(0.5);
    s.setScale(2, 3);
    expect(s.scaleX).toBe(2);
    expect(s.scaleY).toBe(3);
  });

  it('displayWidth/Height = 整框尺寸 × 缩放；setDisplaySize 反解缩放', () => {
    const s = new MemberSprite(WL_TEX.halo, 48, 48);
    s.setDisplaySize(96, 96);
    expect(s.displayWidth).toBe(96);
    expect(s.scale).toBeCloseTo(2, 10);
    s.setScale(0.5);
    expect(s.displayHeight).toBe(24);
  });

  it('setAlpha 夹紧到 [0,1]；setTint/clearTint 切换 tint', () => {
    const s = new MemberSprite(WL_TEX.disc, 64, 64);
    s.setAlpha(1.7);
    expect(s.alpha).toBe(1);
    s.setAlpha(-0.5);
    expect(s.alpha).toBe(0);
    s.setAlpha(0.4);
    expect(s.alpha).toBe(0.4);
    s.setTint(0xff5c7a);
    expect(s.tint).toBe(0xff5c7a);
    s.clearTint();
    expect(s.tint).toBe(0xffffff);
  });

  it('destroy 幂等：重复销毁无二次副作用（拾取与 tween 完成回调竞争是常态）', () => {
    const { world, drops } = setup();
    const s = world.spawn('drops', WL_TEX.electron, 0, 0);
    s.destroy();
    s.destroy();
    world.flush();
    // 销毁发生在首次 flush 之前 ⇒ 该成员从未上屏：任何槽都没有它的写入
    expect(drops().edits.length).toBe(0);
  });

  it('DEAD 哑元写入无副作用，可安全当作带缺失时的返回值', () => {
    expect(MemberSprite.DEAD.alive).toBe(false);
    MemberSprite.DEAD.setPosition(10, 10).setAlpha(0.5);
    expect(MemberSprite.DEAD.x).toBe(10);
    expect(MemberSprite.DEAD.alive).toBe(false);
  });
});

describe('spawn 与逐出', () => {
  it('未知带返回 DEAD（调用方无需判空）', () => {
    const { world } = setup();
    const s = world.spawn('nope', WL_TEX.disc, 1, 2);
    expect(s).toBe(MemberSprite.DEAD);
  });

  it('带满时 FIFO 逐出最旧的活跃成员，新成员仍能入场', () => {
    const { world, ground } = setup();
    const first = world.spawnDisc('ground', 0, 0, 10, 0xffffff, 1, 12);
    for (let i = 1; i < 8; i += 1) world.spawnDisc('ground', i, i, 10, 0xffffff, 1, 12);
    // 前 8 个正好装满：还不会逐出
    expect(first.alive).toBe(true);
    const ninth = world.spawnDisc('ground', 9, 9, 10, 0xffffff, 1, 12);
    expect(ninth.alive).toBe(true);
    expect(first.alive).toBe(false);
    // 逐出后 flush：槽按 y 升序（1..7, 9），被逐出的 (0,0) 不在任何槽里
    world.flush();
    expect(ground().slot(7).x).toBe(9);
    for (let i = 0; i < 8; i += 1) expect(ground().slot(i).x).not.toBe(0);
  });
});

describe('spawnDisc 尺寸换算', () => {
  it('像素半径 → displayWidth = 整框 64 × (r / 30)', () => {
    const { world, ground } = setup();
    world.spawnDisc('ground', 0, 0, 15, 0x112233, 0.4, 12);
    world.flush();
    const m = ground().slot(0);
    expect(m.x).toBe(0);
    expect(m.tintTopLeft).toBe(0x112233);
    expect(m.alpha).toBeCloseTo(0.4, 10);
    const expectW = DISC_FRAME_PX * (15 / DISC_CONTENT_R);
    expect(m.scaleX).toBeCloseTo(expectW / DISC_FRAME_PX, 10);
  });
});

describe('flush 写槽', () => {
  it('静止成员不重复提交，字段变化后只重写该成员槽', () => {
    const { world, drops } = setup();
    const item = world.spawn('drops', WL_TEX.electron, 40, 60);
    world.flush();
    expect(drops().edits).toHaveLength(1);
    world.flush();
    expect(drops().edits).toHaveLength(1);
    item.x = 52;
    world.flush();
    expect(drops().edits).toHaveLength(2);
    expect(drops().slot(0).x).toBe(52);
  });

  it('写槽顺序 = depth 升序 → y 升序 → 创建序（焦痕 11 永远压在碎屑 12 下面）', () => {
    const { world, ground } = setup();
    // 乱序创建：碎屑（12）先、焦痕（11）后；同 depth 内 y 乱序
    world.spawnDisc('ground', 0, 50, 3, 0x111111, 1, 12);
    world.spawnDisc('ground', 0, 10, 3, 0x222222, 1, 12);
    world.spawnDisc('ground', 0, 30, 10, 0x333333, 0.4, 11);
    world.flush();
    const order = [0, 1, 2].map((i) => ground().slot(i).tintTopLeft);
    expect(order).toEqual([0x333333, 0x222222, 0x111111]);
  });

  it('同 depth 同 y 时按创建序稳定（等价旧显示列表的插入序）', () => {
    const { world, ground } = setup();
    world.spawnDisc('ground', 5, 5, 3, 0xaaaaaa, 1, 12);
    world.spawnDisc('ground', 5, 5, 3, 0xbbbbbb, 1, 12);
    world.flush();
    expect([ground().slot(0).tintTopLeft, ground().slot(1).tintTopLeft]).toEqual([0xaaaaaa, 0xbbbbbb]);
  });

  it('字段完整性：x/y/rotation/scale/alpha/frame/四角 tint 全部落盘', () => {
    const { world, drops } = setup();
    const s = world.spawn('drops', WL_TEX.electron, 40, 60);
    s.setScale(1.15);
    s.setAngle(45);
    s.setAlpha(0.9);
    s.setTint(0x67e8f9);
    world.flush();
    const m = drops().slot(0);
    expect(m.x).toBe(40);
    expect(m.y).toBe(60);
    expect(m.rotation).toBeCloseTo(Math.PI / 4, 10);
    expect(m.scaleX).toBeCloseTo(1.15, 10);
    expect(m.scaleY).toBeCloseTo(1.15, 10);
    expect(m.alpha).toBeCloseTo(0.9, 10);
    expect(m.frame).toBe(WL_TEX.electron);
    expect(m.tintTopLeft).toBe(0x67e8f9);
    expect(m.tintTopRight).toBe(0x67e8f9);
    expect(m.tintBottomLeft).toBe(0x67e8f9);
    expect(m.tintBottomRight).toBe(0x67e8f9);
  });

  it('不可见成员仍占槽（alpha 0），不改变其它成员的槽位索引', () => {
    const { world, drops } = setup();
    const a = world.spawn('drops', WL_TEX.electron, 0, 0);
    world.spawn('drops', WL_TEX.electron, 10, 10);
    a.setVisible(false);
    world.flush();
    expect(drops().slot(0).alpha).toBe(0);
    expect(drops().slot(1).x).toBe(10);
  });

  it('成员销毁后槽位前移，缩水的尾巴被清成「不铺像素」', () => {
    const { world, drops } = setup();
    world.spawn('drops', WL_TEX.electron, 0, 0);
    const b = world.spawn('drops', WL_TEX.electron, 10, 0);
    world.spawn('drops', WL_TEX.electron, 20, 0);
    world.flush();
    b.destroy();
    world.flush();
    expect(drops().slot(0).x).toBe(0);
    expect(drops().slot(1).x).toBe(20);
    const tail = drops().slot(2);
    expect(tail.alpha).toBe(0);
    expect(tail.scaleX).toBe(0);
    expect(tail.scaleY).toBe(0);
  });

  it('clear() 后全部槽清零，带回到空状态', () => {
    const { world, drops } = setup();
    world.spawn('drops', WL_TEX.electron, 0, 0);
    world.spawn('drops', WL_TEX.electron, 10, 0);
    world.flush();
    world.clear();
    world.flush();
    for (const i of [0, 1]) {
      expect(drops().slot(i).alpha).toBe(0);
      expect(drops().slot(i).scaleX).toBe(0);
    }
    expect(world.getBandCount('drops')).toBe(0);
  });
});

describe('PRE_RENDER 挂钩', () => {
  it('flush 挂在场景 PRE_RENDER 上：任何 update 路径（含早退）之后都会落盘', () => {
    const { world, drops, emit } = setup();
    world.spawn('drops', WL_TEX.electron, 7, 8);
    // 模拟引擎在 render 前发射 PRE_RENDER —— 不手动调 flush()
    emit('prerender');
    expect(drops().slot(0).x).toBe(7);
    expect(drops().slot(0).y).toBe(8);
  });

  it('SHUTDOWN 之后挂钩解除，flush 不再被调用', () => {
    const { world, drops, emit } = setup();
    world.spawn('drops', WL_TEX.electron, 1, 1);
    emit('shutdown');
    const editsBefore = drops().edits.length;
    world.spawn('drops', WL_TEX.electron, 2, 2);
    emit('prerender');
    expect(drops().edits.length).toBe(editsBefore);
  });
});

/** 分带夹具：enemyView 虚拟带 → enemyBack(99.4) / enemyFront(100.5)，锚点可逐帧写。 */
function setupSplit() {
  const layers = new Map<string, FakeLayer>();
  const { scene, emit } = makeFakeScene();
  const specs: WorldBandSpec[] = [
    { key: 'enemyBack', depth: 99.4, blend: BLEND_NORMAL, capacity: 8 },
    { key: 'enemyFront', depth: 100.5, blend: BLEND_NORMAL, capacity: 8 },
    { key: 'enemyView', depth: 0, blend: BLEND_NORMAL, capacity: 8, splitBack: 'enemyBack', splitFront: 'enemyFront' }
  ];
  const world = new WorldLayer(scene, specs, (spec) => {
    if (spec.splitBack) return null;
    const layer = new FakeLayer();
    layers.set(spec.key, layer);
    return layer;
  });
  return {
    world,
    emit,
    back: () => layers.get('enemyBack') as FakeLayer,
    front: () => layers.get('enemyFront') as FakeLayer
  };
}

describe('虚拟分带（敌人主体夹住固定深度的玩家）', () => {
  it('量化 y < 锚点 → back，≥ 锚点 → front（同桶归前，与旧插入序一致）', () => {
    const { world, back, front } = setupSplit();
    world.setSplitAnchorY(1000);
    // 桶边界：round(y*0.01)——940→9（上一桶→back）；960/1000→10（同桶→front）
    world.spawn('enemyView', WL_TEX.disc, 0, 940);
    world.spawn('enemyView', WL_TEX.disc, 10, 960);
    world.spawn('enemyView', WL_TEX.disc, 20, 1000);
    world.flush();
    expect(back().edits.length).toBe(1);
    expect(front().edits.length).toBe(2);
  });

  it('锚点逐帧更新：成员随玩家移动跨带，原侧尾巴清零', () => {
    const { world, back, front } = setupSplit();
    const s = world.spawn('enemyView', WL_TEX.disc, 0, 800);
    world.setSplitAnchorY(500);
    world.flush();
    expect(back().edits.length).toBe(0);
    expect(front().edits.length).toBe(1);
    // 玩家走到 1200：敌人（800）落到玩家上方 → back；front 本帧只剩尾巴清零
    world.setSplitAnchorY(1200);
    world.flush();
    expect(back().edits.length).toBe(1);
    expect(front().edits.length).toBe(2); // 上一帧的写入 + 尾巴清零
    expect(front().slot(0).alpha).toBe(0);
    // 玩家走回 300 → 又跨回 front（front: 1 原写 + 1 清零 + 1 重写 = 3）
    world.setSplitAnchorY(300);
    world.flush();
    expect(s.alive).toBe(true);
    expect(front().edits.length).toBe(3);
    expect(front().slot(0).y).toBe(800);
    // back 本帧只剩尾巴清零（清掉第二帧写入的成员）
    expect(back().edits.length).toBe(2);
    expect(back().slot(0).alpha).toBe(0);
  });

  it('虚拟带成员销毁后两个实体带都不再写它', () => {
    const { world, back, front } = setupSplit();
    world.setSplitAnchorY(1000);
    const a = world.spawn('enemyView', WL_TEX.disc, 0, 500);
    world.spawn('enemyView', WL_TEX.disc, 0, 1500);
    world.flush();
    const backEdits1 = back().edits.length;
    const frontEdits1 = front().edits.length;
    expect(backEdits1).toBe(1);
    expect(frontEdits1).toBe(1);
    a.destroy();
    world.flush();
    expect(world.getBandCount('enemyView')).toBe(1);
    // back 只清尾巴；front 的存活成员未变，不重复提交。
    expect(back().edits.length).toBe(backEdits1 + 1); // +1 = 尾巴清零
    expect(back().slot(0).alpha).toBe(0);
    expect(front().edits.length).toBe(frontEdits1);
  });

  it('虚拟带内排序键仍生效（同侧成员按 depth→y→seq 排）', () => {
    const { world, back } = setupSplit();
    world.setSplitAnchorY(2000);
    world.spawn('enemyView', WL_TEX.disc, 0, 100).setDepth(105);
    world.spawn('enemyView', WL_TEX.disc, 0, 150).setDepth(101);
    world.flush();
    expect(back().slot(0).y).toBe(150);
    expect(back().slot(1).y).toBe(100);
  });
});
