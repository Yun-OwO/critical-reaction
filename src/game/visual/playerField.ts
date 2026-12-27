import Phaser from 'phaser';
import { contactShadow } from './AoBaker';
import { createLightPoolTexture } from './LightPool';
import { FIELD_TEXTURE_SCALE } from './fieldScale';

export const PLAYER_FIELD = { battle: 132, lobby: 112, source: 128, spriteScale: FIELD_TEXTURE_SCALE, cyan: 0x34efff } as const;

/** Preserve the previous world-space collision box, including its offset from the image centre. */
export function playerFootprint(lobby: boolean) {
  // The visible sprite is enlarged, but keep the previous world-space collision footprint.
  const size = (lobby ? PLAYER_FIELD.lobby : PLAYER_FIELD.battle) * PLAYER_FIELD.spriteScale;
  const ratio = (lobby ? 76 : 92) / size;
  const centre = PLAYER_FIELD.source / 2;
  const width = lobby ? PLAYER_FIELD.source : 56;
  const height = lobby ? PLAYER_FIELD.source : 28;
  return {
    width: width * ratio, height: height * ratio,
    x: centre + ((lobby ? 0 : 18) - centre) * ratio,
    y: centre + ((lobby ? 0 : 64) - centre) * ratio
  };
}

/** A black radial alpha falloff on the ground plane, never parented to the rotating pilot. */
export function createPlayerShadow(scene: Phaser.Scene, player: Phaser.GameObjects.Image, size: number) {
  const contact = contactShadow(0, size).outer;
  return scene.add.image(player.x, player.y + contact.offsetY, createLightPoolTexture(scene))
    .setDisplaySize(contact.displayWidth, contact.displayHeight * .74)
    .setTint(0x000000).setBlendMode(Phaser.BlendModes.MULTIPLY).setAlpha(0);
}
