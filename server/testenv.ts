/** Keys a developer's shell often exports (GitHub, Claude, OpenAI tools) that the service picks up as an account or a
 *  session secret. Tests that set up their own accounts clear them first, so they pass whatever the shell has (#1313). */
export const SHELL_KEYS = ['GH_TOKEN', 'ANTHROPIC_API_KEY', 'CODEX_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY'] as const;

export function clearShellKeys(env: NodeJS.ProcessEnv = process.env): void {
  for (const k of SHELL_KEYS) delete env[k];
}
