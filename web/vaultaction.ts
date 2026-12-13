// The ⌘K actions of Settings › Passwords ("New vault", "Import passwords", "Set up this computer"): the call can come
// before the page mounts, so the wish waits here until the part that handles it does. Each kind is taken only by the
// component that acts on it, never cleared by one that does not.
export type VaultAction = "new" | "import" | "computer";
export const VAULT_ACTION = "taskdesk:vault-action";
let pending: VaultAction | null = null;

export function setVaultAction(kind: VaultAction) {
  pending = kind;
}

/** The pending wish if it is `kind`: true once, and the wish is gone; a wish of another kind keeps waiting. */
export function takeVaultAction(kind: VaultAction): boolean {
  if (pending !== kind) return false;
  pending = null;
  return true;
}
