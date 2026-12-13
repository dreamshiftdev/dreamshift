// The welcome tour's guide: the website's support Bot, a flat head with turned eyes (MascotFace in Logo.tsx), pops up next to
// each screen with one short line. The screen itself says everything needed; the line is a friendly nudge and never takes a key.
import { MascotFace } from './Logo.tsx';

export function Mascot({ say }: { say: string }) {
  return (
    <div className="mascot">
      <MascotFace />
      <p className="mascot-say">{say}</p>
    </div>
  );
}
