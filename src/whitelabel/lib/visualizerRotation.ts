export const AUTO_ROTATION_SECONDS = [15, 30, 60, 120] as const;
export type RotationSeconds = 0 | typeof AUTO_ROTATION_SECONDS[number];
export type RotationTrigger = 'beat' | 'interval';

export function parseRotationSeconds(value: unknown): RotationSeconds {
  return AUTO_ROTATION_SECONDS.find(seconds => String(seconds) === value) ?? 0;
}

/** Use the strongest kick/bass bin, converted from dB to linear amplitude. */
export function bassEnergy(spectrum: Float32Array, binHz: number): number {
  const first = Math.max(1, Math.ceil(40 / binHz));
  const last = Math.min(spectrum.length - 1, Math.floor(160 / binHz));
  let peak = -Infinity;
  for (let bin = first; bin <= last; bin++) peak = Math.max(peak, spectrum[bin]);
  return Number.isFinite(peak) ? 10 ** (peak / 20) : 0;
}

/** Interval measures audible playback; after it expires, wait briefly for a bass onset. */
export function createPresetRotation() {
  let elapsed = 0;
  let previousTime: number | null = null;
  let baseline = 0;
  let previousEnergy = 0;
  let lastBeat = -Infinity;

  function suspend() {
    previousTime = null;
    baseline = 0;
    previousEnergy = 0;
    lastBeat = -Infinity;
  }

  return {
    suspend,
    reset() { elapsed = 0; suspend(); },
    sample(time: number, energy: number, interval: RotationSeconds): RotationTrigger | null {
      if (!interval) return null;
      if (previousTime === null) {
        previousTime = time;
        baseline = previousEnergy = energy;
        return null;
      }
      const dt = time - previousTime;
      if (dt < 28) return null;
      previousTime = time;
      if (dt > 350) {
        // Coming back from a background tab or a stalled renderer is not playback time.
        baseline = previousEnergy = energy;
        return null;
      }
      elapsed += dt;
      const beat = time - lastBeat >= 250
        && energy > Math.max(0.004, baseline * 1.28)
        && energy > previousEnergy * 1.15;
      if (beat) lastBeat = time;
      const weight = 1 - Math.exp(-dt / 400);
      baseline += weight * (energy - baseline);
      previousEnergy = energy;
      if (elapsed < interval * 1000) return null;
      if (beat) return 'beat';
      return elapsed >= interval * 1000 + 5000 ? 'interval' : null;
    },
  };
}
