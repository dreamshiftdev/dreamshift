// Types of writeatomic.cjs for the service (server/*.ts).
export interface WriteAtomicOptions {
  /** The exact mode of the file (0o600 for keys and tokens). Without it a file keeps its mode, a new one gets 0o666 less the umask. */
  mode?: number;
  /** The mode of folders it makes. */
  dirMode?: number;
  /** A modification time of its own. */
  mtimeMs?: number | null;
}
export function writeFileAtomic(file: string, data: string | NodeJS.ArrayBufferView, opts?: WriteAtomicOptions): void;
export function writeFileAtomicAsync(file: string, data: string | NodeJS.ArrayBufferView, opts?: WriteAtomicOptions): Promise<void>;
