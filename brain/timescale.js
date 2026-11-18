// Slow motion for BeamNG: the game may only run as fast as the brain can
// follow. speed = simulated brain time per wall time (at most ~1).
export const MIN_SCALE = 0.25;

export function nextTimeScale(speed, current) {
  if (speed >= 0.98) return 1; // brain keeps up in real time
  const target = Math.min(1, Math.max(MIN_SCALE, Math.floor(speed * 0.95 * 20) / 20));
  if (speed < current * 0.9) return target; // falling behind: slow down
  if (target >= current + 0.1) return target; // recovered a lot: speed up
  return current; // small wobbles: keep (hysteresis)
}
