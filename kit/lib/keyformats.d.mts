// Types for keyformats.mjs (the secret mask, kit/lib/secretmask.mjs, imports it).
export type KeyFormat = { what: string; any: string; whole: string };
export const KEY_FORMATS: KeyFormat[];
export const PRIVATE_KEY: RegExp;
export function keyPattern(length: 'any' | 'whole', flags?: string): RegExp;
export function keyIn(text: string): string | null;
