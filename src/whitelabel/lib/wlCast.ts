export const CAST_BUTTON_LABEL = 'Cast to a TV';

export const CAST_MESSAGES = {
  noDevice: 'Geen cast-apparaat gevonden',
  cancelled: 'Casten geannuleerd',
  unavailable: 'Casten lukt nu niet',
} as const;

export function canCastLabel(): string {
  return CAST_BUTTON_LABEL;
}

export interface CastActionState {
  remoteSupported: boolean;
  songId: string | null | undefined;
  busy?: boolean;
}

export type CastAction = 'hide' | 'disabled' | 'cast';

export function resolveCastAction(state: CastActionState): CastAction {
  if (!state.remoteSupported) return 'hide';
  if (state.busy || !state.songId) return 'disabled';
  return 'cast';
}

export type CastErrorStage = 'token' | 'prompt';

const PROMPT_ERROR_MAP: Record<string, string> = {
  NotFoundError: CAST_MESSAGES.noDevice,
  NotAllowedError: CAST_MESSAGES.cancelled,
  AbortError: CAST_MESSAGES.cancelled,
};

function readErrorName(err: unknown): string | null {
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = (err as { name?: unknown }).name;
    if (typeof name === 'string' && name.length > 0) return name;
  }
  return null;
}

/**
 * Maps Remote Playback / token-minting failures to safe, user-facing Dutch copy.
 * Never returns raw browser exception messages.
 */
export function mapCastError(err: unknown, stage: CastErrorStage = 'prompt'): string {
  if (stage === 'token') return CAST_MESSAGES.unavailable;
  const name = readErrorName(err);
  if (name && name in PROMPT_ERROR_MAP) {
    return PROMPT_ERROR_MAP[name];
  }
  return CAST_MESSAGES.unavailable;
}
