import { DesktopUpdateFeedUrl, DesktopUpdateSettingsFile } from "@mandat/contract";

// E9g A5 (D-376, Q-054) → D-750 (v1 for macOS): the installed macOS app checks for updates by default, against GitHub
// Releases of SimoSabev/AI-Harness-NOIT. Never in dev (`pnpm desktop`). The person turns it off in Settings → Local
// access (userData/update-settings.json); that switch wins over everything. MANDAT_UPDATE_FEED: `off` turns it off,
// `github` or an https URL of a generic feed (latest-mac.yml next to the installers) choose the feed — the only way to
// get updates in the preview builds (Windows, Linux), which are not tested on a real machine yet (D-639).
// Nothing is downloaded and nothing is installed without the person's click (runUpdateCheck).

export const DEFAULT_FEED = Object.freeze({ provider: "github", owner: "SimoSabev", repo: "AI-Harness-NOIT" } as const);
/** Where the person downloads by hand when an update cannot be installed in place (an unsigned macOS build, D-637). */
export const RELEASES_PAGE = "https://github.com/SimoSabev/AI-Harness-NOIT/releases/latest";

export type UpdateFeed = { provider: "github"; owner: string; repo: string } | { provider: "generic"; url: string };

const OFF = new Set(["off", "0", "false", "never", "no"]);
/** The platform where updates are on by default (the v1 build). */
const DEFAULT_ON = "darwin";

/** What MANDAT_UPDATE_FEED says: "off", a feed, "unset" (empty or missing), or junk (treated as off). */
function envFeed(env: Record<string, string | undefined>): UpdateFeed | "off" | "unset" {
  const v = (env.MANDAT_UPDATE_FEED ?? "").trim();
  if (v === "") return "unset";
  if (OFF.has(v.toLowerCase())) return "off";
  if (v === "github") return { ...DEFAULT_FEED };
  const url = DesktopUpdateFeedUrl.safeParse(v);
  return url.success ? { provider: "generic", url: url.data } : "off";
}

/** The feed to check, or null (no check, no network call, electron-updater not even loaded). */
export function updateFeed(i: { env: Record<string, string | undefined>; packaged: boolean; platform: string; autoCheck: boolean }): UpdateFeed | null {
  if (!i.packaged || !i.autoCheck) return null;
  const e = envFeed(i.env);
  if (e === "off") return null;
  if (e === "unset") return i.platform === DEFAULT_ON ? { ...DEFAULT_FEED } : null;
  return e;
}

/** Whether this build offers updates at all (the switch in Settings is shown only then). */
export function updatesSupported(i: { env: Record<string, string | undefined>; packaged: boolean; platform: string }): boolean {
  return updateFeed({ ...i, autoCheck: true }) !== null;
}

export interface UpdateSettings {
  autoCheck: boolean;
}

/** A missing, unreadable or malformed file → on (the default of the v1 build). */
export function readUpdateSettings(read: () => string | null): UpdateSettings {
  let raw: string | null;
  try {
    raw = read();
  } catch {
    raw = null;
  }
  if (raw === null) return { autoCheck: true };
  try {
    const f = DesktopUpdateSettingsFile.safeParse(JSON.parse(raw));
    return f.success ? { autoCheck: f.data.auto_check } : { autoCheck: true };
  } catch {
    return { autoCheck: true };
  }
}

export function writeUpdateSettings(s: UpdateSettings): string {
  return JSON.stringify(DesktopUpdateSettingsFile.parse({ version: 1, auto_check: s.autoCheck })) + "\n";
}

/** The part of electron-updater's AppUpdater used here (electron-updater 6.8.10, out/AppUpdater.d.ts). */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  setFeedURL(feed: UpdateFeed): void;
  on(event: "update-available" | "update-downloaded" | "error", listener: (arg: unknown) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
}

/** The person's two clicks and the fallback (main.ts: native dialogs). */
export interface UpdateUi {
  askDownload(version: string): Promise<boolean>;
  askRestart(version: string): Promise<boolean>;
  /** the download or the install failed after the person asked for it: offer RELEASES_PAGE */
  installFailed(): void;
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,40})?$/;
const versionOf = (info: unknown): string | null => {
  const v = typeof info === "object" && info !== null ? (info as { version?: unknown }).version : undefined;
  return typeof v === "string" && SEMVER.test(v) ? v : null;
};

/**
 * D-750: one check. electron-updater's defaults (download at once, install on quit) are turned off first; an offer is
 * shown only for a plain semver; Download is the first click, Restart and install the second. A failed check (offline,
 * no latest-mac.yml in the release) is quiet; a failure after the person clicked Download offers the download page.
 */
export async function runUpdateCheck(u: UpdaterLike, feed: UpdateFeed, ui: UpdateUi): Promise<void> {
  u.autoDownload = false;
  u.autoInstallOnAppQuit = false;
  let asked = false;
  let failed = false;
  const fail = () => {
    if (failed) return;
    failed = true;
    ui.installFailed();
  };
  u.on("update-available", (info) => {
    const v = versionOf(info);
    if (!v || asked) return;
    void ui.askDownload(v).then((yes) => {
      if (!yes) return;
      asked = true;
      u.downloadUpdate().catch(fail);
    });
  });
  u.on("update-downloaded", (info) => {
    const v = versionOf(info);
    if (!v) return;
    void ui.askRestart(v).then((yes) => {
      if (!yes) return;
      try {
        u.quitAndInstall();
      } catch {
        fail();
      }
    });
  });
  u.on("error", () => {
    if (asked) fail();
  });
  u.setFeedURL(feed);
  try {
    await u.checkForUpdates();
  } catch {
    // quiet: offline, a release without latest-mac.yml, GitHub rate limit
  }
}
