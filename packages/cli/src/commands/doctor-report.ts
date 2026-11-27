import { anonymize } from "@mandat/contract";
// E7ж (v5 т. 3.7): `mandat doctor --report` — what Simo sends from macOS / Windows (WSL2) / Linux into docs/setup:
// the checks with their error codes and details without paths, the home directory, the user name or IP addresses.
export interface ReportCheck { name: string; ok: boolean; detail: string; info?: boolean }
export interface DoctorReport { os: string; arch: string; ok: boolean; checks: { name: string; ok: boolean; code: string | null; detail: string }[] }

// D-752: the cleaning lives in packages/contract (diagnostics.ts), shared with the desktop's crash log and report.
export { anonymize } from "@mandat/contract";
export function doctorReport(i: { platform: string; release: string; arch: string; checks: ReportCheck[]; home: string; user: string }): DoctorReport {
  const a = (t: string) => anonymize(t, { home: i.home, user: i.user });
  return {
    os: `${i.platform} ${i.release.split(".")[0] ?? i.release}`,
    arch: i.arch,
    ok: i.checks.every((c) => c.ok || c.info === true),
    checks: i.checks.map((c) => ({ name: c.name, ok: c.ok, code: /\bE_[A-Z_]+\b/.exec(c.detail)?.[0] ?? null, detail: a(c.detail).slice(0, 300) })),
  };
}
