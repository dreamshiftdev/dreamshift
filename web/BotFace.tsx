// Rim themes use "g:smile:<color>:<theme>". Earlier glyph and emoji values appear as details on Rim.
// BotFaceEdit opens the picker below the face on hover or focus.
import type { Expression } from "./botface.ts";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Button, Chip } from "./ui.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";
import { useT } from "./i18n.ts";

/** The glyphs: thin outlines on a 24 grid (1.5 stroke, round caps, no fills), like the desktop app's project icons. */
const GLYPHS: Record<string, ReactNode> = {
  flask: <path d="M9.5 3h5M10 3v6.2L4.8 18.3A1.8 1.8 0 0 0 6.4 21h11.2a1.8 1.8 0 0 0 1.6-2.7L14 9.2V3M7.2 15h9.6" />,
  coffee: <><path d="M4.5 9h12v4.5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z" /><path d="M16.5 10.5h1.2a2.3 2.3 0 0 1 0 4.6h-1.5M8 3.5v2.5M11.5 3.5v2.5" /></>,
  bell: <><path d="M3.5 18h17M5 18a7 7 0 0 1 14 0" /><path d="M12 8.5V11M2.5 21h19" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M8 3v4M16 3v4M3.5 10h17" /></>,
  checklist: <><path d="M3.5 6.5l1.8 1.8 3.2-3.5" /><circle cx="6" cy="17" r="2.2" /><path d="M12.5 7h8M12.5 17h8" /></>,
  timer: <><circle cx="12" cy="13.5" r="7.5" /><path d="M9.5 2.5h5M12 13.5l3-3" /></>,
  note: <><path d="M6.5 3.5h11a3 3 0 0 1 3 3V14l-6.5 6.5H6.5a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3z" /><path d="M14 20.5V16a2 2 0 0 1 2-2h4.5" /></>,
  heart: <path d="M12 20.5s-8.5-5-8.5-11A4.7 4.7 0 0 1 12 6.9a4.7 4.7 0 0 1 8.5 2.6c0 6-8.5 11-8.5 11z" />,
  bolt: <path d="M13.5 2.5L5 13.5h6l-1 8 8.5-11h-6z" />,
  star: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />,
  inbox: <><path d="M3.5 13.5l2.6-7.2A2 2 0 0 1 8 5h8a2 2 0 0 1 1.9 1.3l2.6 7.2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /><path d="M3.5 13.5h5l1.5 2.5h4l1.5-2.5h5" /></>,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5c.9 1.4 2.1 2.1 3.5 2.1s2.6-.7 3.5-2.1M9 9.5h.01M15 9.5h.01" /></>,
  ghost: <><path d="M5 20.5V11a7 7 0 0 1 14 0v9.5l-2.3-2-2.3 2-2.4-2-2.4 2-2.3-2z" /><path d="M9.5 10.5h.01M14.5 10.5h.01" /></>,
  owl: <><path d="M5 4.5l2.5 2h9l2.5-2v10a7 7 0 0 1-7 7 7 7 0 0 1-7-7z" /><circle cx="9.2" cy="11" r="2" /><circle cx="14.8" cy="11" r="2" /><path d="M12 13.5v1.5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  moon: <><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /><path d="M17 3.5v3M15.5 5h3" /></>,
  cloud: <path d="M7 19a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.9 9.6 4.7 4.7 0 0 1 17.5 19z" />,
  home: <><path d="M3.5 10.5L12 3.5l8.5 7V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19z" /><path d="M9.5 20.5v-6h5v6" /></>,
  gift: <><rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M5 12v7a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7M12 8v12.5M12 8C10.5 4 7 4 7 6s3 2 5 2zm0 0c1.5-4 5-4 5-2s-3 2-5 2z" /></>,
  ticket: <><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M14 6v2M14 11v2M14 16v2" /></>,
  book: <><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z" /><path d="M12 6.5v13" /></>,
  cap: <><path d="M12 4.5L2 9.5l10 5 10-5z" /><path d="M6 11.5v4.5c1.5 1.8 3.8 2.5 6 2.5s4.5-.7 6-2.5v-4.5M22 9.5v5" /></>,
  atom: <><ellipse cx="12" cy="12" rx="9.5" ry="3.8" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(60 12 12)" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(120 12 12)" /><path d="M12 12h.01" /></>,
  dna: <path d="M8 2.5c0 5 8 4.5 8 9.5s-8 4.5-8 9.5M16 2.5c0 5-8 4.5-8 9.5s8 4.5 8 9.5M9 5h6M8.2 12h7.6M9 19h6" />,
  planet: <><circle cx="12" cy="12" r="5.5" /><ellipse cx="12" cy="12" rx="10.5" ry="3.2" transform="rotate(-22 12 12)" /></>,
  bulb: <><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.200 1 2V16h5v-.1c0-.8.4-1.500 1-2A6 6 0 0 0 12 3z" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.500-2.200-.6-1.300.2-2.300 1.500-2.300H17a4 4 0 0 0 4-4C21 6.500 17 3 12 3z" /><path d="M7.500 11.500h.01M10.500 7.500h.01M15.500 8h.01" /></>,
  brush: <><path d="M18.4 2.8a2 2 0 0 1 2.8 2.8L12 14.8 9.2 12z" /><path d="M9.2 12C6.9 12 5.2 13.7 5.2 16c0 2-1.5 3-2.7 3.5 1.400.9 3.400 1.500 5.500 1.500 3 0 5-2 5-4.700" /></>,
};

const companions = ["rim", "doctor", "banker", "developer", "builder", "gardener"] as const;
const isCompanion = (glyph: string): glyph is typeof companions[number] => companions.some((name) => name === glyph);

/** Natural default color for each avatar so the picker feels varied and fits each theme. */
const DEFAULT_COLORS: Record<string, string> = {
  rim: "purple",
  doctor: "red",
  banker: "yellow",
  developer: "teal",
  builder: "blue",
  gardener: "green",
  flask: "teal",
  coffee: "orange",
  bell: "yellow",
  calendar: "purple",
  checklist: "blue",
  timer: "red",
  note: "yellow",
  heart: "red",
  bolt: "yellow",
  star: "orange",
  inbox: "blue",
  ghost: "purple",
  owl: "orange",
  sun: "yellow",
  moon: "purple",
  cloud: "blue",
  home: "green",
  gift: "pink",
  ticket: "orange",
  book: "teal",
  cap: "blue",
  atom: "teal",
  dna: "pink",
  planet: "purple",
  bulb: "yellow",
  palette: "pink",
  brush: "red",
};

/** Integrated accessories drawn directly onto the Rim body (hats, ears, antennas, toppers). */
const ACCESSORIES: Record<string, ReactNode> = {
  doctor: (
    <>
      <path d="M20 17c0-7 5-12 12-12s12 5 12 12z" />
      <path d="M32 8.5v6M29 11.5h6" fill="none" strokeWidth="2.5" />
    </>
  ),
  banker: <path d="M16 17h32M21 17V5h22v12M21 13h22" />,
  developer: (
    <>
      <path d="M10 31a22 22 0 0 1 44 0" fill="none" strokeWidth="3.5" />
      <rect x="1.5" y="25" width="7" height="16" rx="3.5" />
      <rect x="55.5" y="25" width="7" height="16" rx="3.5" />
    </>
  ),
  builder: <path d="M19 18c0-8 5-13 13-13s13 5 13 13zM16 18h32M32 5v8" />,
  gardener: <path d="M31 19C31 11 22 5 16 7c0 8 6 11 15 12 0-9 5-15 14-16 0 9-5 15-14 16Z" />,
  flask: (
    <>
      <path d="M12 15h40" fill="none" strokeWidth="2.5" />
      <circle cx="24" cy="14" r="6.5" />
      <circle cx="40" cy="14" r="6.5" />
      <circle cx="24" cy="14" r="2.2" fill="var(--bg)" stroke="none" />
      <circle cx="40" cy="14" r="2.2" fill="var(--bg)" stroke="none" />
    </>
  ),
  coffee: <path d="M21 17v-2a5 5 0 0 1 2-8.5 7 7 0 0 1 18 0 5 5 0 0 1 2 8.5v2z" />,
  bell: <path d="M12 17a8 8 0 0 1 11-11zM52 17a8 8 0 0 0-11-11zM32 6v9M28 6h8" />,
  timer: (
    <>
      <path d="M32 7v8M47 10l4 4" fill="none" strokeWidth="3" />
      <rect x="26" y="4" width="12" height="4.5" rx="2" />
    </>
  ),
  heart: <path d="M32 18s-10-5-10-10a5.2 5.2 0 0 1 10-1.8A5.2 5.2 0 0 1 42 8c0 5-10 10-10 10z" />,
  bolt: <path d="M35 2l-10 10h6l-2 7 11-11h-6z" />,
  star: <path d="M17 17l3-11 7 6 5-8 5 8 7-6 3 11z" />,
  inbox: <path d="M18 17c0-7 6-12 14-12s14 5 14 12zM14 17h38c0-3-3-4-8-4" />,
  ghost: <path d="M14 17h36M21 17L32 2l11 15z" />,
  owl: <path d="M11 20L10 6l12 9zM53 20l1-14-12 9z" />,
  sun: <path d="M32 2v8M19 5l4 7M45 5l-4 7M10 13l6 4M54 13l-6 4" fill="none" strokeWidth="3" />,
  moon: (
    <>
      <path d="M18 17c3-9 12-13 24-11-3 3-3 7 1 11z" />
      <circle cx="46" cy="7" r="3.5" />
    </>
  ),
  cloud: <path d="M16 17a6 6 0 0 1 3-11 8 8 0 0 1 15-2 7 7 0 0 1 12 6 5 5 0 0 1 1 7z" />,
  home: (
    <>
      <path d="M40 7v7h5V7z" />
      <path d="M11 18L32 3l21 15z" />
    </>
  ),
  gift: (
    <>
      <path d="M32 16c-5-8-14-9-14-3s9 5 14 3zm0 0c5-8 14-9 14-3s-9 5-14 3z" />
      <circle cx="32" cy="15.5" r="3" />
    </>
  ),
  cap: (
    <>
      <path d="M21 12v5c4 2 18 2 22 0v-5" />
      <path d="M32 3l19 6-19 6-19-6z" />
      <path d="M48 10v9" fill="none" />
    </>
  ),
  atom: (
    <>
      <path d="M22 16l-5-10M42 16l5-10" fill="none" strokeWidth="2.5" />
      <circle cx="17" cy="5.5" r="3" />
      <circle cx="47" cy="5.5" r="3" />
    </>
  ),
  planet: (
    <>
      <path d="M32 15V9" fill="none" />
      <circle cx="32" cy="7" r="4.5" />
      <ellipse cx="32" cy="7" rx="10" ry="2.6" fill="none" transform="rotate(-15 32 7)" />
    </>
  ),
  bulb: (
    <>
      <path d="M27 10a5 5 0 1 1 10 0c0 2-1.5 3-1.5 4.5h-7C28.5 13 27 12 27 10z" />
      <path d="M19 6l3 2M45 6l-3 2M32 1v2" fill="none" strokeWidth="2" />
    </>
  ),
  palette: (
    <>
      <path d="M16 17c1-7 9-12 18-11 8 1 14 5 14 11z" />
      <path d="M34 6l2-3" fill="none" />
    </>
  ),
};
function pointerFace(target: Element) {
  return target instanceof SVGSVGElement ? target : target.querySelector<SVGSVGElement>(".srow-face .rim, .rim");
}

export function followBotPointer({ currentTarget, pointerType, clientX, clientY }: PointerEvent<Element>) {
  if (pointerType === "touch") return;
  const face = pointerFace(currentTarget);
  if (!face) return;
  // Measure the stable SVG so the eyes keep looking at the pointer during a hop.
  const box = face.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const x = (clientX - box.left) / box.width - 0.5;
  const y = (clientY - box.top) / box.height - 0.5;
  const scale = 1 / Math.max(0.45, Math.hypot(x, y));
  face.style.setProperty("--look-x", `${x * scale * 9}px`);
  face.style.setProperty("--look-y", `${y * scale * 7}px`);
  face.dataset.looking = "";
}

function rowHop(face: SVGSVGElement) {
  return face.querySelector(".rim-head")?.getAnimations().find(
    (animation) => animation instanceof CSSAnimation && animation.animationName === "rim-hop",
  );
}

export function startBotRowHover(event: PointerEvent<Element>) {
  followBotPointer(event);
  if (event.pointerType === "touch") return;
  const face = pointerFace(event.currentTarget);
  if (!face) return;
  face.dataset.hopping = "";
  const animation = rowHop(face);
  if (animation) {
    animation.effect?.updateTiming({ iterations: Infinity });
    animation.currentTime = 0;
  }
}

export function stopBotPointer({ currentTarget }: PointerEvent<Element>) {
  const face = pointerFace(currentTarget);
  if (face) delete face.dataset.looking;
}

export function stopBotRowHover(event: PointerEvent<Element>) {
  stopBotPointer(event);
  const face = pointerFace(event.currentTarget);
  if (!face) return;
  const animation = rowHop(face);
  const duration = animation?.effect?.getComputedTiming().duration;
  const time = animation?.currentTime;
  if (animation && typeof time === "number" && typeof duration === "number" && duration > 0) {
    animation.effect?.updateTiming({ iterations: Math.floor(time / duration) + 1 });
  } else {
    delete face.dataset.hopping;
  }
}

function Rim({ glyph, color, size, state, badge, rowHover }: { glyph: string; color?: string; size?: number; state: Expression; badge?: ReactNode; rowHover: boolean }) {
  const defaultColor = DEFAULT_COLORS[glyph] ?? "purple";
  const accent = color ?? FACE_COLORS.find((c) => c.id === defaultColor)?.css;
  const accessory = ACCESSORIES[glyph];
  return (
    <svg className={`bot-glyph rim rim-${state}`} data-theme={glyph}
      onPointerEnter={rowHover ? undefined : followBotPointer}
      onPointerMove={rowHover ? undefined : followBotPointer}
      onPointerLeave={rowHover ? undefined : stopBotPointer}
      onPointerCancel={rowHover ? undefined : stopBotPointer}
      onAnimationEnd={rowHover ? (event) => {
        if (event.animationName === "rim-hop") delete event.currentTarget.dataset.hopping;
      } : undefined}
      width={size ?? "1em"} height={size ?? "1em"} viewBox="0 0 64 64" aria-hidden="true">
      <g className="rim-head">
        <rect x="3" y="15" width="58" height="41" rx="20.5" fill={accent} />
        <rect x="6" y="17" width="52" height="35" rx="17.5" fill="var(--ink)" />
        <path d="M12 30q4-8 12-9" fill="none" stroke={accent} strokeWidth="2" opacity=".45" strokeLinecap="round" />
        <path
          className="rim-eyes"
          fill="none"
          stroke="var(--bg)"
          strokeLinecap="round"
          strokeWidth={state === "Asleep" || state === "Happy" ? 4 : 6}
          d={state === "Asleep" ? "M19 37q4 4 8 0M37 37q4 4 8 0" : state === "Happy" ? "M19 37q4 -8 8 0M37 37q4 -8 8 0" : "M23 32v6M41 32v6"}
        />
        <path className="rim-gaze" d="M23 32v6M41 32v6" stroke="var(--bg)" strokeWidth="6" strokeLinecap="round" />
        <g className="rim-detail" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill={accent}>
          {accessory}
          {!accessory && badge && (
            <>
              <rect x="39" y="3" width="21" height="21" rx="6" />
              <g className="rim-badge" transform="translate(42 6) scale(.625)" fill="none" strokeWidth="2.5">
                {badge}
              </g>
            </>
          )}
        </g>
      </g>
    </svg>
  );
}

export const GLYPH_NAMES = Object.keys(GLYPHS);

/** The colors of the picker (the first row of the desktop app); "" is the text color. */
export const FACE_COLORS: { id: string; css: string }[] = [
  { id: "red", css: "#d65a55" },
  { id: "orange", css: "#d9784a" },
  { id: "yellow", css: "#e5a840" },
  { id: "green", css: "#669f4f" },
  { id: "teal", css: "#54998a" },
  { id: "blue", css: "#5b8fd9" },
  { id: "purple", css: "#7a67cc" },
  { id: "pink", css: "#c25a85" },
];

export function parseFace(face: string): { glyph: string; color: string } | null {
  // Clients that only know glyphs still get a smile in the chosen colour.
  const rim = /^g:smile:([a-z]*):([a-z]+)$/.exec(face);
  if (rim && isCompanion(rim[2])) return { glyph: rim[2], color: rim[1] };
  const m = /^g:([a-z]+)(?::([a-z]*))?$/.exec(face);
  if (!m) return null;
  // A glyph this build does not know (a newer one, or a typo from an agent) still draws an icon, never the raw "g:…" text.
  return { glyph: isCompanion(m[1]) || Object.hasOwn(GLYPHS, m[1]) ? m[1] : "star", color: m[2] ?? "" };
}

export const makeFace = (glyph: string, color: string) =>
  isCompanion(glyph) ? `g:smile:${color}:${glyph}` : `g:${glyph}${color ? `:${color}` : ""}`;

/** The text form of a face for sentences ("Take over ... ?", titles): empty for a drawn glyph. */
export const faceText = (face: string) => (parseFace(face) ? "" : face);

export function BotFace({ face, size, state = "Idle", rowHover = false }: { state?: Expression; face: string; size?: number; rowHover?: boolean }) {
  const g = parseFace(face);
  const css = FACE_COLORS.find((c) => c.id === g?.color)?.css;
  const theme = g && g.glyph !== "smile" ? g.glyph : "rim";
  const badge = g ? g.glyph !== "smile" && GLYPHS[g.glyph] : face && (
    <text x="12" y="13" textAnchor="middle" dominantBaseline="central" fill="var(--ink)" stroke="none" fontSize="21">
      {face}
    </text>
  );
  return <Rim glyph={theme} state={state} color={css} size={size} badge={badge} rowHover={rowHover} />;
}

/** Themes, colors and details preview on the same animated face. */
export function FacePicker({ face, onPick }: { face: string; onPick: (f: string) => void }) {
  const tr = useT();
  const cur = parseFace(face) ?? { glyph: "", color: "" };
  const glyph = !cur.glyph || cur.glyph === "smile" ? "rim" : cur.glyph;
  const companionNames = {
    rim: tr("Rim"), doctor: tr("Doctor"), banker: tr("Banker"),
    developer: tr("Developer"), builder: tr("Builder"), gardener: tr("Gardener"),
  };
  return (
    <div className="face-picker">
      <div className="face-glyphs" role="radiogroup" aria-label={tr("Avatar")}>
        {[...companions, ...GLYPH_NAMES.filter((n) => n !== "smile" && !isCompanion(n))].map((n) => {
          const label = isCompanion(n) ? companionNames[n] : n;
          const selected = glyph === n;
          const preview = makeFace(n, selected ? cur.color : "");
          return (
            <Chip key={n} radio square on={selected} aria-label={label} title={label} onClick={() => onPick(makeFace(n, selected ? cur.color : ""))}>
              <BotFace face={preview} size={56} />
            </Chip>
          );
        })}
      </div>
      <div className="face-colors" role="radiogroup" aria-label={tr("Color")}>
        {FACE_COLORS.map((c) => (
          <Chip
            key={c.id}
            radio
            square
            on={cur.color === c.id}
            aria-label={c.id}
            style={{ background: c.css }}
            onClick={() => onPick(makeFace(glyph, c.id))}
          />
        ))}
        <Chip
          radio
          square
          on={!cur.color}
          aria-label={tr("No color")}
          className="none"
          onClick={() => onPick(makeFace(glyph, ""))}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M5.6 5.6l12.8 12.8" />
          </svg>
        </Chip>
      </div>
    </div>
  );
}

/** The icon with the inline picker: hover the icon (or click it, or Enter on it) and the picker opens below it in a
 *  Popover; a pick is saved at once. Radix keeps it on screen, closes it on Esc or a click outside, and a click or key
 *  open moves the focus into it (a hover open leaves the focus where it is). */
export function BotFaceEdit({
  face,
  onPick,
  size,
  className,
  state,
}: {
  state?: Expression;
  face: string;
  onPick: (f: string) => void;
  size?: number;
  className?: string;
}) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  // The face picked here shows at once and is the base of the next pick: the Bot list catches up only after the save.
  const [shown, setShown] = useState(face);
  useEffect(() => setShown(face), [face]);
  const pick = (f: string) => {
    setShown(f);
    onPick(f);
  };
  const t = useRef<number>(0);
  const byHover = useRef(false);
  const show = () => {
    window.clearTimeout(t.current);
    if (!open) byHover.current = true;
    setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(t.current);
    if (byHover.current) t.current = window.setTimeout(() => setOpen(false), 180);
  };
  useEffect(() => () => window.clearTimeout(t.current), []);
  return (
    <span className="face-edit" onMouseEnter={show} onMouseLeave={hide}>
      <Popover
        open={open}
        onOpenChange={(o) => {
          window.clearTimeout(t.current);
          byHover.current = false;
          setOpen(o);
        }}
      >
        <PopoverTrigger asChild>
          <Button variant="ghost" className={`face-edit-btn ${className ?? ""}`} aria-label={tr("Change the icon")}>
            <BotFace face={shown} size={size} state={state} />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="face-pop"
          aria-label={tr("Change the icon")}
          onMouseEnter={show}
          onMouseLeave={hide}
          onClick={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => byHover.current && e.preventDefault()}
        >
          <FacePicker face={shown} onPick={pick} />
        </PopoverContent>
      </Popover>
    </span>
  );
}
