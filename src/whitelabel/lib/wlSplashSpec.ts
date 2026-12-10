/**
 * Timing and geometry for the White Label startup splash — the reference constants from
 * the Android app (`SplashScreen.kt`, `WhiteLabelSplashSpec`). Kept in a JSX-free module
 * so the unit test can assert them against the Android numbers without a browser.
 */
export const WL_SPLASH_SPEC = {
  dropMs: 750,
  spinMs: 2600,
  tonearmDelayMs: 1000,
  tonearmMs: 1000,
  tonearmStartDeg: -28,
  tonearmEndDeg: 4,
  wordmarkDelayMs: 1600,
  autoAdvanceMs: 4200,
  glowAlpha: 0.28,
  labelRatio: 0.56,
} as const;

export const WL_SPLASH_RING_TEXT = 'BEATMONKEY · SINCE 2024 · BEATMONKEY · SINCE 2024 · ';
