declare module 'virtual:wl-butterchurn-presets' {
  export const PRESET_NAMES: readonly string[];
  export const PRESETS: Readonly<Record<string, Record<string, unknown>>>;
}
