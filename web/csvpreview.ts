import type { CsvPreview } from "./api.ts";
import { csvText } from "./csvtext.ts";

// A second pick can overtake either the file read or the server's preview.
export async function csvPreview(
  file: File,
  preview: (text: string, name: string) => Promise<CsvPreview>,
  current: () => boolean,
  show: (file: { name: string; text: string; preview: CsvPreview }) => void,
) {
  const text = csvText(new Uint8Array(await file.arrayBuffer()));
  if (!current()) return;
  const result = await preview(text, file.name);
  if (current()) show({ name: file.name, text, preview: result });
}
