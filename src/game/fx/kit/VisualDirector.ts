/**
 * 表现总监（VisualDirector）——「战斗说发生了什么，这里决定画面怎么回应」。
 *
 * `visualEvent.ts` 很早定义好了 `VisualEvent` / `VisualPhase` / `VisualTier` /
 * `VisualEventGate` / `DualClock`，但一直**没有接上真实管线**（只在文档与类型里存在）。
 * 本组件把它接上：GameScene 只 `emit()` 一个语义事件，由这里分派到各个表现 sink。
 *
 * 为什么只有一部分表现走事件：
 *  - **多 sink 共同响应**的事（一次击杀要同时：镜头档位 + 破碎粒子 + 残渣 + HUD）
 *    才值得做事件 —— 事件价值来自「一处发射、多处订阅」与去重/降级；
 *  - **单一形状的瞬发特效**（一次白闪、一簇火花）直接用组件调用更短、更直白，
 *    套一层事件总线只会增加间接层（这也是旧版 `FxPool` 直接调用的合理之处）。
 *
 * 因此本组件的定位是**编排层**，不是「所有特效的必经之路」。
 *
 * 去重与降级：
 *  - `VisualEventGate` 按 `eventId` 去重（同一事件被多个订阅者/多帧重复触发时只播一次）；
 *  - 档位（G0..G3）与重要性由事件自带，低档位/低重要性的事件在预算紧张时被牺牲。
 */

import type { VisualEvent, VisualEventDraft, VisualKind } from '../../visual/visualEvent';
import { makeVisualEvent, VisualEventGate } from '../../visual/visualEvent';
import { fromFxPoint } from './point';
import type { GlintFx } from './GlintFx';
import type { FlyFx } from './FlyFx';
import type { ParticleFx } from './ParticleFx';
import type { ShockFx } from './ShockFx';
import type { CinematicFx } from './CinematicFx';

export interface DirectorSinks {
  glint: GlintFx;
  fly: FlyFx;
  particles: ParticleFx;
  shock: ShockFx;
  camera: CinematicFx;
}

export class VisualDirector {
  private readonly gate = new VisualEventGate();

  public constructor(private readonly sinks: DirectorSinks) {}

  /**
   * 发射一个表现事件。返回 false 表示被去重闸门拦下（同 eventId 已播过）。
   * `draft` 只需给出必要字段，其余走 `KIND_DEFAULTS`。
   */
  public emit(draft: VisualEventDraft): boolean {
    const event = makeVisualEvent(draft);
    if (!this.gate.accept(event)) return false;
    this.dispatch(event);
    return true;
  }

  /** 已接收的事件数（调试/测试）。 */
  public get size(): number {
    return this.gate.size;
  }

  /** 换房/重开：清空去重记录（不清画面，画面由各 sink 自行 clearRoom）。 */
  public reset(): void {
    this.gate.reset();
  }

  public cancelRoom(roomId: string, active: readonly VisualEvent[] = []): VisualEvent[] {
    return this.gate.cancelRoom(roomId, active as VisualEvent[]);
  }

  /**
   * 事件 → sink 的分派表。
   *
   * 每个分支只调用**已经组件化**的 sink；未列出的 kind 静默忽略
   * （默认 no-op 而不是抛错：表现缺失不该中断战斗）。
   */
  private dispatch(event: VisualEvent): void {
    const at = fromFxPoint(event.world);
    const intensity = event.intensity;
    switch (event.kind as VisualKind) {
      case 'world.enemy.death': {
        const elite = event.data?.elite === true;
        this.sinks.particles.deathBurst(
          at.x,
          at.y,
          typeof event.data?.tint === 'number' ? event.data.tint : 0x8a94a6,
          elite ? 26 : 16,
          elite ? 6 : 4,
          { size: 96, life: 0.55, up: 0.5 }
        );
        break;
      }
      case 'world.electron.transfer': {
        const toX = event.data?.toX;
        const toY = event.data?.toY;
        if (typeof toX !== 'number' || typeof toY !== 'number') break;
        this.sinks.fly.stream(at, { x: toX, y: toY }, {
          count: Math.max(1, Math.round((event.data?.count as number | undefined) ?? 6)),
          color: typeof event.data?.color === 'number' ? event.data.color : 0x67e8f9,
          radius: 4,
          alpha: 1,
          endScale: 1,
          durationMs: 260,
          staggerMs: 45,
          depth: 6
        });
        break;
      }
      case 'world.pickup': {
        this.sinks.glint.pop(at.x, at.y, event.data?.tint as number ?? 0x67e8f9, 40, event.tier, {
          intensity,
          scaleTo: 1.6,
          rise: -14
        });
        break;
      }
      case 'player.hurt': {
        // 白闪：小面积、短促，是「我挨打了」的硬提示。
        // 参数与改造前 `damagePlayer` 里那段手写 tween 逐项一致（含 Linear —— 原实现没写缓动）。
        this.sinks.glint.pop(at.x, at.y, 0xffffff, 56, event.tier, {
          intensity,
          alpha: 0.4,
          durationMs: 120,
          scaleTo: 1.3,
          depth: 5,
          ttlMs: 320,
          ease: 'Linear'
        });
        break;
      }
      case 'player.dash': {
        const tint = (event.data?.tint as number | undefined) ?? 0x67e8f9;
        const dirX = typeof event.data?.dirX === 'number' ? event.data.dirX : 0;
        const dirY = typeof event.data?.dirY === 'number' ? event.data.dirY : -1;
        if (event.data?.second === true || event.data?.second === 1) {
          // 二段冲刺：空爆（预压 → 爆开 → 余波 → 碎屑尘）。
          // 半径与碎屑量都跟事件强度走，档位预算由 glintSpec / FxPool 自己兜。
          this.sinks.shock.blast(at.x, at.y, {
            radius: 190,
            color: tint,
            depth: 7,
            direction: { x: dirX, y: dirY },
            intensity,
            debris: 24,
            dust: 10
          });
        } else {
          // 一段冲刺：一圈小气环（只交代「这里刚有位移」，不抢二段的力）
          this.sinks.glint.ring(at.x, at.y, 12, 46, tint, { durationMs: 220, alpha: 0.5 });
        }
        break;
      }
      default:
        break;
    }
  }
}
