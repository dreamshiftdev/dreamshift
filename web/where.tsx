// The desktop app's first screen where it has no Taskdesk service of its own (Windows): the welcome tour's "Where
// should your agents live?" (web/TourWhere.tsx), the same screens as the tour on a Mac or Linux, without "only this
// computer". The app ships this page in resources/web (scripts/build-desktop.mjs) and loads it from
// taskdesk-app://local/where.html while no server is set (electron/main.cjs, electron/apppage.cjs); joining a server,
// setting one up and the setup's live watch go through the same desktop calls as the tour (electron/preload.cjs).
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import '@fontsource/geist-mono/400.css';
import '@fontsource/geist-mono/500.css';
import './tailwind.css';
import './tokens.css';
import './styles.css';
import './featurestyles.ts';
import { localizeKeys } from './keys.ts';
import { startTooltips } from './tooltip.ts';
import { WhereFlow } from './TourWhere.tsx';

document.documentElement.classList.add('electron');
localizeKeys(document.body);
for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, (e) => e.preventDefault());

function Where() {
  const [warn, setWarn] = useState(false);
  return (
    <div className="tour">
      <div className="tour-top">
        <span className="tour-brand">
          <svg className="tour-logo" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="14" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeDasharray="60.9 27.0" transform="rotate(-112 24 24)" /><circle cx="11.1" cy="18.5" r="4.5" fill="var(--live)" /></svg> Taskdesk
        </span>
      </div>
      <div className="tour-body">
        <WhereFlow warn={warn} setWarn={setWarn} />
      </div>
    </div>
  );
}

startTooltips();
createRoot(document.getElementById('root')!).render(<Where />);
