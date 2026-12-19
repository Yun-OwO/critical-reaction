export function rollPressureFraction(fraction: number, random: () => number): boolean {
  return fraction > 0 && random() < fraction;
}
