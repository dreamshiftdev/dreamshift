// Small priority icon shared by the sidebar To-dos list (Todos.tsx) and the full To-dos page (Issues.tsx), kept out of
// Issues.tsx so the full page loads on demand.
import { useT } from "./i18n.ts";
import { PRIORITY_NAMES } from "./issues.ts";

export function PriorityIcon({ p }: { p: number }) {
  const tr = useT();
  if (p === 1)
    return (
      <svg className="is-prio urgent" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={tr("Urgent")}>
        <rect x="1" y="1" width="12" height="12" rx="3" fill="var(--danger)" />
        <path d="M7 3.8v4M7 10v.2" stroke="var(--surface)" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  if (!p)
    return (
      <svg className="is-prio" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={tr("No priority")}>
        <path d="M3 7h1.5M6.25 7h1.5M9.5 7H11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  return (
    <svg className="is-prio" width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={tr(PRIORITY_NAMES[p])}>
      {[0, 1, 2].map((i) => (
        <rect key={i} x={2 + i * 3.7} y={9 - i * 3} width="2.6" height={3 + i * 3} rx=".8" fill="currentColor" opacity={i < 5 - p ? 1 : 0.25} />
      ))}
    </svg>
  );
}
