// The phone app's download as a QR code (the TestFlight link), next to the codes the phone scans to join or pair
// (Settings › Environments › Taskdesk network › Add a phone, and Settings › Phone app). Pointing the phone's camera at it
// opens TestFlight, so nobody has to copy a link from the computer to the phone.
// Every QR code is drawn by web/QrCode.tsx (sharp, black on white, opens full screen).
import { type ReactNode } from 'react';
import { TESTFLIGHT_PUBLIC } from './phoneapp.ts';
import { useT } from './i18n.ts';
import { QrCode } from './QrCode.tsx';

/** One QR code of `text` with its step above and what to do below. */
export function QrTile({ step, text, alt, children }: { step: string; text: string | null | undefined; alt: string; children?: ReactNode }) {
  return (
    <figure className="qr-tile">
      <figcaption className="qr-step">{step}</figcaption>
      <div className="pair-qr">
        <QrCode text={text} alt={alt} />
      </div>
      {children && <div className="qr-note">{children}</div>}
    </figure>
  );
}

/** Step 1: get the app. The iPhone app from TestFlight by QR code; Android's Google Play test is by invitation for now. */
export function GetAppTile({ step }: { step?: string }) {
  const tr = useT();
  return (
    <QrTile step={step ?? tr('Get the phone app')} text={TESTFLIGHT_PUBLIC} alt={tr('QR code: the Taskdesk phone app on TestFlight')}>
      <span>{tr('iPhone: point the Camera at it, it opens TestFlight.')}</span>
      <a href={TESTFLIGHT_PUBLIC} target="_blank" rel="noreferrer">
        {tr('Open the TestFlight link')}
      </a>
    </QrTile>
  );
}
