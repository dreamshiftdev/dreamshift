import { api } from './api.ts';
import { favKey, type Fav } from './modelpicker.ts';

let favCache: Fav[] | null = null;
let favRevision = 0;
const favSubs = new Set<() => void>();

export const getFavorites = () => favCache;

export function subscribeFavorites(notify: () => void) {
  favSubs.add(notify);
  return () => favSubs.delete(notify);
}

function updateFavorites(next: Fav[]) {
  favCache = next;
  favSubs.forEach((notify) => notify());
}

export const loadFavorites = () =>
  api.settings().then((settings) => {
    favRevision++;
    updateFavorites(settings.favorites ?? []);
  }, () => {});

export function toggleFavorite(favorite: Fav) {
  const was = favCache ?? [];
  const key = favKey(favorite);
  const next = was.some((pick) => favKey(pick) === key) ? was.filter((pick) => favKey(pick) !== key) : [...was, favorite];
  const revision = ++favRevision;
  updateFavorites(next);
  return api.setFavorites(next, was).catch(() => {
    if (revision === favRevision) updateFavorites(was);
  });
}
