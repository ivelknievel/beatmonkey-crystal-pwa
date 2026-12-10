import { useCallback, useEffect, useRef } from 'react';
import apeSeal from '../assets/ape-seal-hi.png';
import { WL_SPLASH_RING_TEXT, WL_SPLASH_SPEC } from '../lib/wlSplashSpec';
import './wlSplash.css';

/**
 * White Label startup splash, mirrored 1:1 from the Android reference
 * (`SplashScreen.kt`, `WhiteLabelSplashSpec`): a vinyl platter that drops in over 750 ms
 * (translateY -110%, scale 1.22 -> 1), spins at 2600 ms per revolution while a tonearm
 * swings from -28 deg to 4 deg after one second, the BEATMONKEY wordmark fades in at
 * 1600 ms, and everything hands over to the app at 4200 ms or on tap ("TAP TO SKIP").
 *
 * Colours come from the active theme (booth background, waveMid glow, booth ink), so the
 * splash follows the same four themes as the rest of the app.
 */
export { WL_SPLASH_SPEC, WL_SPLASH_RING_TEXT } from '../lib/wlSplashSpec';

export function WlSplash({ onDone }: { onDone: () => void }) {
  const finished = useRef(false);
  const finishOnce = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    onDone();
  }, [onDone]);

  useEffect(() => {
    const timer = window.setTimeout(finishOnce, WL_SPLASH_SPEC.autoAdvanceMs);
    return () => window.clearTimeout(timer);
  }, [finishOnce]);

  return (
    <button
      type="button"
      className="wl-splash"
      data-testid="wl-splash"
      aria-label="Beatmonkey intro. Tap to skip."
      onClick={finishOnce}
    >
      <span className="sp-top" aria-hidden="true" />
      <span className="sp-block" aria-hidden="true">
        <span className="sp-stage">
          <span className="sp-glow" />
          <span className="sp-drop">
            <span className="sp-disc">
              <span className="sp-sheen" />
              <span className="sp-label">
                <img className="sp-seal" src={apeSeal} alt="" />
                <svg className="sp-ring" viewBox="0 0 200 200" aria-hidden="true">
                  <defs>
                    <path id="sp-ring-path" d="M 100,100 m -84,0 a 84,84 0 1,1 168,0 a 84,84 0 1,1 -168,0" fill="none" />
                  </defs>
                  <text dy="6">
                    <textPath href="#sp-ring-path" startOffset="0">{WL_SPLASH_RING_TEXT}</textPath>
                  </text>
                </svg>
                <span className="sp-spindle" />
              </span>
            </span>
          </span>
          <span className="sp-arm"><span className="sp-arm-head" /></span>
          <span className="sp-pivot" />
        </span>
        <span className="sp-wordmark">BEATMONKEY</span>
      </span>
      <span className="sp-skip" aria-hidden="true">TAP TO SKIP</span>
    </button>
  );
}