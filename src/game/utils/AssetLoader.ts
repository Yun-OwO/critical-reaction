import Phaser from 'phaser';
import { fieldKey, fieldSheets } from '../visual/fieldMotion';
import { allSfxFiles } from '../data/sfx';

export function loadGameAssets(scene: Phaser.Scene): void {
  scene.load.setPath('assets');
  for (const [key, sheet] of Object.entries(fieldSheets)) {
    const pages = sheet.pages ?? [{ frameStart: 0, frames: sheet.frames, cols: sheet.cols }];
    pages.forEach((page, pageIndex) => {
      const suffix = pageIndex ? `-p${pageIndex}` : '';
      scene.load.spritesheet(fieldKey(key, pageIndex), `fields/${key}${suffix}.webp`, {
        frameWidth: sheet.width, frameHeight: sheet.height, endFrame: page.frames - 1
      });
    });
  }
  scene.load.svg('hydrogen-core', 'sprites/actors/hydrogen-core.svg', { width: 128, height: 128 });
  scene.load.svg('free-radical', 'sprites/enemies/free-radical.svg', { width: 96, height: 96 });
  scene.load.svg('oxidizer', 'sprites/enemies/oxidizer.svg', { width: 96, height: 96 });
  scene.load.svg('polymer', 'sprites/enemies/polymer.svg', { width: 112, height: 112 });
  scene.load.svg('reducer', 'sprites/enemies/reducer.svg', { width: 96, height: 96 });
  scene.load.svg('acid-drop', 'sprites/enemies/acid-drop.svg', { width: 96, height: 96 });
  scene.load.svg('photom', 'sprites/enemies/photom.svg', { width: 96, height: 96 });
  scene.load.svg('monomer', 'sprites/enemies/monomer.svg', { width: 96, height: 96 });
  scene.load.svg('catalyst', 'sprites/enemies/catalyst.svg', { width: 96, height: 96 });
  // Boss：世界显示 220 × bossScale（1.0–1.4×）= 220–308 世界 px，再乘 cameraZoom
  // （1080p 档 1.05、2160p 档 2.1）→ 内部分辨率里约 231–647px。192 的 raster 在
  // 1080p 已被拉伸 1.2–1.7×，2160p 达 2.4–3.4×，霓虹描边先糊；384 = viewBox 的
  // 2 倍（整数倍，纵横比不变），约 +1.8MB 显存，栅格化只发生在加载期。
  scene.load.svg('boss-titration', 'sprites/enemies/boss-titration.svg', { width: 384, height: 384 });
  scene.load.svg('boss-electrolysis', 'sprites/enemies/boss-electrolysis.svg', { width: 384, height: 384 });
  scene.load.svg('boss-chain', 'sprites/enemies/boss-chain.svg', { width: 384, height: 384 });
  scene.load.svg('boss-oxidation', 'sprites/enemies/boss-oxidation.svg', { width: 384, height: 384 });
  // 音效：语义清单驱动（data/sfx.ts 是「语义 key ↔ 资产」的唯一事实源）。
  // 改造前这里是 18 行硬编码，且 5 个 chemic 音源命名是拼音音节、语义对不上
  // （只能靠注释硬凑），导致音效与它代表的事件之间没有稳定关联。
  for (const file of allSfxFiles()) {
    // Phaser 的 audio key 不带扩展名
    const key = file.replace(/\.[^.]+$/, '');
    scene.load.audio(key, `audio/${file}`);
  }
  // BGM：chemic 的 adven 系列（5 首，单个 2.5-5.6MB，共 22MB）。
  // 何忆卫的 13 首 BGM 是完整配乐（含 intro/loop 分轨），本作用不上——它们是为
  // 有明确关卡结构的游戏做的，本作是单场景 roguelite，音乐只需要氛围层。
  for (let i = 0; i < 5; i += 1) scene.load.audio('bgm-' + i, 'audio/bgm-adven' + i + '.mp3');
  // Chemic 玻璃器皿：浅蓝描边扁平风，与本作描边几何语言不冲突，保留 PNG
  scene.load.image('tex-beaker', 'textures/beaker.png');
  scene.load.image('tex-flask', 'textures/flask.png');
  // 群系地物：手绘描边几何 SVG，化学主题（晶格 / 分子球棍 / 苯环 / 滴定管 / 高分子链）。
  // 原 chemic 的 rock/mushroom/flower/anthemy/thick 是像素手绘的花花草草，既与本作
  // 深色描边几何的场景风格割裂，也不贴化学题材，故整体重绘；raster 尺寸沿用原 PNG，
  // 以免影响 terrain 里按 width/height 推导的 2.5D 投影与底部阴影尺寸。
  scene.load.svg('chem-lattice', 'sprites/decor/lattice.svg', { width: 64, height: 64 });
  scene.load.svg('chem-molecule', 'sprites/decor/molecule.svg', { width: 64, height: 64 });
  scene.load.svg('chem-benzene', 'sprites/decor/benzene.svg', { width: 64, height: 64 });
  scene.load.svg('chem-burette', 'sprites/decor/burette.svg', { width: 64, height: 64 });
  scene.load.svg('chem-polymer', 'sprites/decor/polymer.svg', { width: 256, height: 64 });
  // 房间类型图标与祝福拾取点（2026-10-17）：与玩家/敌人同一套视觉语言
  // （简洁几何 + 霓虹勾线 + 硬边明暗面）。原先房间图标是一个汉字/字符，
  // 拾取点是一个纯圆，信息量低且与实体美术不匹配。
  //
  // 文件名直接由 key 推导（room-combat → room-combat.svg）。曾经把
  // 「key 后缀」当成文件名写成 combat.svg，结果 9 张图全部 404——
  // 而 vite 的 SPA fallback 让它返回 200 + index.html，
  // Phaser 拿到 HTML 去 parseFromString 当 SVG 解析，报的是
  // 「undefined.hasAttribute」，跟「文件不存在」完全对不上号。
  const ROOM_ICON_KEYS = [
    'room-combat', 'room-treasure', 'room-shop', 'room-extraction', 'room-boss',
    'room-finalBoss', 'room-pool', 'room-elite', 'room-event', 'room-dye'
  ] as const;
  for (const key of ROOM_ICON_KEYS) {
    scene.load.svg(key, `sprites/icons/${key}.svg`, { width: 80, height: 88 });
  }
  // 地图宝箱专用的工业几何锁舱标识：粗结构线 + 流动信号轨，另由 bake-fields 烘焙动画。
  scene.load.svg('map-chest', 'sprites/icons/map-chest.svg', { width: 96, height: 96 });
  scene.load.svg('boon-pickup', 'sprites/icons/boon-pickup.svg', { width: 96, height: 96 });
  // 地面实物瓦片（v0.2.3）：tloor 中性石板 / tbc 群系色地表，2.5D 投影贴地
  scene.load.svg('biome-tloor', 'sprites/decor/tile-slab.svg', { width: 64, height: 64 });
  scene.load.svg('biome-tbc', 'sprites/decor/tile-surface.svg', { width: 375, height: 135 });
}
