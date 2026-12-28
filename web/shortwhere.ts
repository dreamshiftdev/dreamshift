import { clipEnd } from "../shared/text/clip.ts";

/** A long path keeps its end ("…/bin/headscale"), never starting on the second half of an emoji. Pure. */
export const shortWhere = (s: string, max = 40) => (s.length > max ? `…${clipEnd(s, max - 1)}` : s);
