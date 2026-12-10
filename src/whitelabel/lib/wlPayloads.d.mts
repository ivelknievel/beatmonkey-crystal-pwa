export interface ReportSetInput {
  id: string;
  artist: string;
  title: string;
}

export interface ReportBody {
  album_id: string;
  artist: string;
  title: string;
  album: string;
}

export interface ArtistFixBody {
  album_id: string;
  artist: string;
}

export interface ArtistCheck {
  status: string;
  reason: string;
  stored_artist: string;
  effective_artist: string;
  suggested: string | null;
  candidates: string[];
  ambiguous: boolean;
}

export interface FavouriteMomentInput {
  set_id: string;
  start_seconds: number;
  artist: string;
  title: string;
  remix?: string | null;
  display_time: string;
  set_title: string;
  dj_name: string;
}

export interface FavouriteMomentBody {
  set_id: string;
  start_seconds: number;
  artist: string;
  title: string;
  remix?: string;
  display_time: string;
  set_title: string;
  dj_name: string;
}

export function buildReportBody(set: ReportSetInput): ReportBody;
export function buildArtistFixBody(albumId: string, artist: string): ArtistFixBody;
export function buildManualMapUrl(set: Pick<ReportSetInput, 'artist' | 'title'>, url: string, apiBase?: string): string;
export function isValidHttpUrl(raw: string): boolean;
export function youtubeMomentUrl(youtubeUrl: string, seconds: number): string;
export function youtubeSearchUrl(query: string): string;
export function parseArtistGate(status: number, body: unknown): ArtistCheck | null;
export function buildFavouriteMomentBody(input: FavouriteMomentInput): FavouriteMomentBody;
