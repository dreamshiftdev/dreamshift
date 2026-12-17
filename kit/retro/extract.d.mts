export type RetroEpisode = { task: string; title: string; cwd?: string; type: string; at: string; [k: string]: unknown };
export type RetroMetrics = Record<string, number | string | null>;
export function extract(input: {
  tasks: { id: string; title?: string; cwd?: string; owner?: string | null; imported?: { at: number } | null }[];
  eventsOf: (id: string) => object[];
  person?: string | null;
  since: number;
  until?: number;
}): { metrics: RetroMetrics; episodes: RetroEpisode[] };
export function readData(data: string, extraEventDirs?: string[]): { tasks: { id: string }[]; eventsOf: (id: string) => object[] };
