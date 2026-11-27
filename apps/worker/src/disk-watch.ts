// D-760 (threat P9): the run volume /m (work tree, node_modules, out) is a plain Docker volume — Docker gives it no size
// of its own on every host (--storage-opt needs overlay2 on xfs with pquota). /tmp and /home/agent are capped tmpfs.
// So the worker measures /m from inside the agent container while it runs and stops the agent over the limit
// (agent:disk_full → UNKNOWN, no export). A du that fails or is too slow is "unknown", never a stop.

/** 8 GiB: a large pnpm/npm monorepo with node_modules fits; a disk-filling loop does not get far past it. */
export const DEFAULT_RUN_DISK_MB = 8192;
const MIN_MB = 256;
const MAX_MB = 1_048_576;

/** MANDAT_RUN_DISK_MB (a whole number of MiB, 256…1048576), else the default. */
export function runDiskLimitMb(env: Record<string, string | undefined>): number {
  const raw = env.MANDAT_RUN_DISK_MB ?? "";
  if (!/^\d{1,7}$/.test(raw)) return DEFAULT_RUN_DISK_MB;
  const n = Number(raw);
  return n >= MIN_MB && n <= MAX_MB ? n : DEFAULT_RUN_DISK_MB;
}

/** `docker exec` argv: du of /m only (-x: one file system, so a mount below it is not counted), in KiB, no shell. */
export function duArgs(container: string): string[] {
  return ["exec", container, "du", "-skx", "/m"];
}

/** The KiB du printed for /m (its last line `<n>\t/m`); null when there is none. */
export function parseDuKb(stdout: string): number | null {
  const m = /^(\d+)\s+\/m\s*$/m.exec(stdout);
  return m ? Number(m[1]) : null;
}

export function overDisk(kb: number | null, limitMb: number): boolean {
  return kb !== null && kb > limitMb * 1024;
}
