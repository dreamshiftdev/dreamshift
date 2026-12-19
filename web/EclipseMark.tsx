// Eclipse Rising: the Dreamshift icon in motion, for the screens where the app connects to a server (web/css/eclipse.css).
// It is a picture, never the only sign of waiting: the shimmering line of text under it stays (docs/ui.md).
import { useT } from './i18n.ts';

/** `connecting` plays the rise and then breathes; `connected` flares one ring; `idle` is the sphere low, no corona. */
export function EclipseMark({ size = 72, state = 'connecting' }: { size?: number; state?: 'connecting' | 'connected' | 'idle' }) {
  const tr = useT();
  return (
    <div
      className="eclipse"
      data-state={state}
      style={{ ['--ec-size' as string]: `${size}px` }}
      role="img"
      aria-label={tr('Loading…')}
    >
      <div className="eclipse-glow" />
      <div className="eclipse-window"><div className="eclipse-sphere" /></div>
      <div className="eclipse-flare" />
    </div>
  );
}
