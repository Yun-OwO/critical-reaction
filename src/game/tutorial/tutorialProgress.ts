/** Return to lobby must not consume battle steps or mark the entire tutorial done. */
export function findSceneStep(
  steps: ReadonlyArray<{ where: 'lobby' | 'battle' }>,
  resume: number,
  where: 'lobby' | 'battle'
): number | null {
  for (let i = Math.max(0, resume); i < steps.length; i++) {
    if (steps[i].where === where) return i;
  }
  return null;
}
