/** D-925: org mode for the online web (each profile pays with its own key); null = off (the desktop and the CLI). */
export function orgModeFromEnv(env: Record<string, string | undefined>): { operatorFallback: boolean } | null {
  if (env.MANDAT_PROXY_ORG_KEYS !== "1") return null;
  return { operatorFallback: env.MANDAT_PROXY_OPERATOR_FALLBACK === "1" };
}
