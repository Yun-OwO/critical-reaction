/**
 * 状态面板 BGM 低通（用户 2026-11-28）。
 *
 * 契约：
 *   - 打开面板：当前 BGM 的末级节点改接到 BiquadFilter(lowpass, 1200Hz) 再回主输出；
 *   - 关闭面板：频率渐回 20kHz（旁路），不重连节点、不爆音；
 *   - 换曲：旧滤波器必须断开，新曲按当前面板状态直接挂好低通；
 *   - 非 WebAudio（HTML5Audio 兜底）：没有节点图，静默跳过，不能崩。
 *
 * 用假 WebAudio 节点图而不是真 AudioContext：node 环境下没有音频输出，
 * 这里要钉住的是「连线关系与频率值」，不是听感。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BgmManager } from '../src/game/utils/BgmManager';
import { P } from '../src/config/params';

interface FakeFilter {
  type: string;
  frequency: {
    value: number;
    cancelScheduledValues: ReturnType<typeof vi.fn>;
    setValueAtTime: ReturnType<typeof vi.fn>;
    linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  };
  Q: { value: number };
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  context: { currentTime: number };
}

function harness() {
  const destination = { name: 'destination' };
  const filters: FakeFilter[] = [];
  const context: any = {
    currentTime: 0,
    createBiquadFilter: vi.fn(() => {
      const filter: any = {
        type: '',
        frequency: {
          value: 0,
          cancelScheduledValues: vi.fn(),
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
        },
        Q: { value: 0 },
        connect: vi.fn(),
        disconnect: vi.fn(),
        context: null,
      };
      filter.context = context;
      filters.push(filter);
      return filter;
    }),
  };
  const panner = { connect: vi.fn(), disconnect: vi.fn() };
  const sound: any = {
    play: vi.fn(() => true),
    once: vi.fn(),
    stop: vi.fn(),
    manager: { context, destination },
    pannerNode: panner,
    spatialNode: null,
    volumeNode: { connect: vi.fn(), disconnect: vi.fn() },
  };
  const scene: any = { sound: { add: vi.fn(() => sound) } };
  return { scene, sound, panner, filters, destination };
}

const managers: BgmManager[] = [];
function makeManager(scene: any): BgmManager {
  const m = new BgmManager(scene as never);
  managers.push(m);
  return m;
}

afterEach(() => {
  for (const m of managers.splice(0)) m.stop();
});

describe('BGM 低通：状态面板', () => {
  it('开面板把 BGM 末级节点串到低通，关面板把截止频率拉回旁路', () => {
    const h = harness();
    const bgm = makeManager(h.scene);
    bgm.start();

    expect(h.sound.play, 'BGM 未播放').toHaveBeenCalled();
    expect(h.filters, '未创建低通滤波器').toHaveLength(1);
    const filter = h.filters[0];
    expect(filter.type, '滤波器类型不是 lowpass').toBe('lowpass');
    expect(h.panner.disconnect, '未断开末级节点旧连线').toHaveBeenCalled();
    expect(h.panner.connect, '末级节点未接低通').toHaveBeenCalledWith(filter);
    expect(filter.connect, '低通未接回主输出').toHaveBeenCalledWith(h.destination);
    expect(filter.frequency.value, '默认应处于旁路频率').toBe(20000);
    expect(filter.Q.value, 'Q 不是 1.2').toBe(P.audio.lowpassQ);
    expect(h.scene.sound.add, 'BGM 音量不是 30%').toHaveBeenCalledWith(expect.stringMatching(/^bgm-/), { volume: P.audio.bgmVolume });

    bgm.setLowPass(true);
    expect(filter.frequency.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      P.audio.lowpassCutoffHz, P.audio.lowpassRampSec);
    bgm.setLowPass(false);
    expect(filter.frequency.linearRampToValueAtTime).toHaveBeenLastCalledWith(
      P.audio.lowpassBypassHz, P.audio.lowpassRampSec);
  });

  it('面板打开期间换曲：旧滤波器断开，新曲直接以低通频率挂载', () => {
    const h = harness();
    const bgm = makeManager(h.scene);
    bgm.start();
    const firstFilter = h.filters[0];

    bgm.setLowPass(true);
    // 模拟 BGM 播完：BgmManager 在 once('complete') 里随机下一首
    const onComplete = h.sound.once.mock.calls[0]?.[1] as (() => void) | undefined;
    expect(onComplete, '未监听 complete 事件').toBeTypeOf('function');
    onComplete!();

    expect(firstFilter.disconnect, '旧曲滤波器未断开').toHaveBeenCalled();
    expect(h.filters, '换曲后未创建新滤波器').toHaveLength(2);
    expect(h.filters[1].frequency.value, '新曲没有按面板状态落位低通').toBe(P.audio.lowpassCutoffHz);
  });

  it('没有节点图（HTML5Audio 兜底）时静默跳过且不崩', () => {
    const h = harness();
    delete h.sound.manager;
    delete h.sound.pannerNode;
    const bgm = makeManager(h.scene);
    expect(() => {
      bgm.start();
      bgm.setLowPass(true);
      bgm.setLowPass(false);
    }).not.toThrow();
    expect(h.filters, '不应凭空创建滤波器').toHaveLength(0);
  });

  it('stop() 会断开低通并复位面板状态', () => {
    const h = harness();
    const bgm = makeManager(h.scene);
    bgm.start();
    const filter = h.filters[0];
    bgm.setLowPass(true);
    bgm.stop();
    expect(h.sound.stop).toHaveBeenCalled();
    expect(filter.disconnect).toHaveBeenCalled();

    // 重新 start 时不应继承上一次的面板低通
    h.scene.sound.add.mockClear();
    bgm.start();
    expect(h.filters[1]?.frequency.value, 'stop 后低通状态未复位').toBe(20000);
  });
});
