import { describe, expect, it } from "vitest";
import { DEFAULT_FEED, readUpdateSettings, runUpdateCheck, updateFeed, updatesSupported, writeUpdateSettings } from "./updater.js";
import type { UpdateUi, UpdaterLike } from "./updater.js";

const mac = { packaged: true, platform: "darwin", autoCheck: true } as const;

// D-750 (v1 for macOS): on by default in the installed macOS app, with the GitHub Releases feed (Q-054); never in dev;
// the person's switch in Settings turns it off; the preview builds (Windows, Linux) only with MANDAT_UPDATE_FEED.
describe("update feed (D-376, Q-054, D-750)", () => {
  it("the installed macOS app checks GitHub Releases of SimoSabev/AI-Harness-NOIT with nothing set", () => {
    expect(updateFeed({ ...mac, env: {} })).toEqual({ provider: "github", owner: "SimoSabev", repo: "AI-Harness-NOIT" });
    expect(updateFeed({ ...mac, env: { MANDAT_UPDATE_FEED: "  " } })).toEqual(DEFAULT_FEED);
    expect(DEFAULT_FEED.owner).toBe("SimoSabev");
  });
  it("dev is always off, whatever is set", () => {
    expect(updateFeed({ ...mac, packaged: false, env: {} })).toBeNull();
    expect(updateFeed({ ...mac, packaged: false, env: { MANDAT_UPDATE_FEED: "github" } })).toBeNull();
  });
  it("the person's switch off wins over everything, the env too", () => {
    expect(updateFeed({ ...mac, autoCheck: false, env: {} })).toBeNull();
    expect(updateFeed({ ...mac, autoCheck: false, env: { MANDAT_UPDATE_FEED: "github" } })).toBeNull();
  });
  it("MANDAT_UPDATE_FEED=off turns it off; github or an https URL choose the feed", () => {
    for (const v of ["off", "OFF", "0", "false", "never"]) expect(updateFeed({ ...mac, env: { MANDAT_UPDATE_FEED: v } })).toBeNull();
    expect(updateFeed({ ...mac, env: { MANDAT_UPDATE_FEED: "github" } })).toEqual(DEFAULT_FEED);
    expect(updateFeed({ ...mac, env: { MANDAT_UPDATE_FEED: "https://dl.example.org/harness" } })).toEqual({ provider: "generic", url: "https://dl.example.org/harness" });
  });
  it("http, file and junk → off (never a feed that is not https)", () => {
    for (const v of ["http://dl.example.org/harness", "file:///tmp/x", "yes"]) expect(updateFeed({ ...mac, env: { MANDAT_UPDATE_FEED: v } })).toBeNull();
  });
  it("Windows and Linux are preview builds: off by default, on only with MANDAT_UPDATE_FEED", () => {
    for (const platform of ["win32", "linux"]) {
      expect(updateFeed({ ...mac, platform, env: {} })).toBeNull();
      expect(updateFeed({ ...mac, platform, env: { MANDAT_UPDATE_FEED: "github" } })).toEqual(DEFAULT_FEED);
    }
  });
  it("supported: packaged macOS, or a preview build with a feed set", () => {
    expect(updatesSupported({ packaged: true, platform: "darwin", env: {} })).toBe(true);
    expect(updatesSupported({ packaged: false, platform: "darwin", env: {} })).toBe(false);
    expect(updatesSupported({ packaged: true, platform: "linux", env: {} })).toBe(false);
    expect(updatesSupported({ packaged: true, platform: "linux", env: { MANDAT_UPDATE_FEED: "github" } })).toBe(true);
    expect(updatesSupported({ packaged: true, platform: "darwin", env: { MANDAT_UPDATE_FEED: "off" } })).toBe(false);
  });
});

describe("the person's switch (D-750)", () => {
  it("a missing or broken file → on; the file holds only the boolean", () => {
    expect(readUpdateSettings(() => null)).toEqual({ autoCheck: true });
    expect(readUpdateSettings(() => "not json")).toEqual({ autoCheck: true });
    expect(readUpdateSettings(() => JSON.stringify({ version: 1, auto_check: "no" }))).toEqual({ autoCheck: true });
    expect(readUpdateSettings(() => JSON.stringify({ version: 1, auto_check: false }))).toEqual({ autoCheck: false });
    expect(writeUpdateSettings({ autoCheck: false })).toBe('{"version":1,"auto_check":false}\n');
  });
});

function fakeUpdater() {
  const listeners = new Map<string, (arg: unknown) => void>();
  const calls: string[] = [];
  const u: UpdaterLike & { emit(ev: string, arg?: unknown): void } = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    setFeedURL: (f) => void calls.push(`feed:${f.provider}`),
    on: (ev, cb) => void listeners.set(ev, cb as (arg: unknown) => void),
    checkForUpdates: async () => void calls.push("check"),
    downloadUpdate: async () => void calls.push("download"),
    quitAndInstall: () => void calls.push("install"),
    emit: (ev, arg) => listeners.get(ev)?.(arg),
  };
  return { u, calls };
}
function fakeUi(answers: { download: boolean; restart: boolean }) {
  const seen: string[] = [];
  const ui: UpdateUi = {
    askDownload: async (v) => (seen.push(`ask-download:${v}`), answers.download),
    askRestart: async (v) => (seen.push(`ask-restart:${v}`), answers.restart),
    installFailed: () => void seen.push("failed"),
  };
  return { ui, seen };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

// D-750: electron-updater's own defaults download at once and install on quit. Here nothing is downloaded and nothing
// is installed without a click: Download → then Restart and install.
describe("an update needs the person's click, twice (D-750)", () => {
  it("auto download and install on quit are turned off before the check", async () => {
    const { u, calls } = fakeUpdater();
    await runUpdateCheck(u, DEFAULT_FEED, fakeUi({ download: false, restart: false }).ui);
    expect(u.autoDownload).toBe(false);
    expect(u.autoInstallOnAppQuit).toBe(false);
    expect(calls).toEqual(["feed:github", "check"]);
  });
  it("Later on the offer → nothing downloaded, nothing installed", async () => {
    const { u, calls } = fakeUpdater();
    const { ui, seen } = fakeUi({ download: false, restart: false });
    await runUpdateCheck(u, DEFAULT_FEED, ui);
    u.emit("update-available", { version: "0.2.0" });
    await tick();
    expect(seen).toEqual(["ask-download:0.2.0"]);
    expect(calls).not.toContain("download");
    expect(calls).not.toContain("install");
  });
  it("Download → downloaded → Restart → installed; Later after the download → not installed", async () => {
    const a = fakeUpdater();
    const ua = fakeUi({ download: true, restart: true });
    await runUpdateCheck(a.u, DEFAULT_FEED, ua.ui);
    a.u.emit("update-available", { version: "0.2.0" });
    await tick();
    a.u.emit("update-downloaded", { version: "0.2.0" });
    await tick();
    expect(a.calls).toEqual(["feed:github", "check", "download", "install"]);

    const b = fakeUpdater();
    await runUpdateCheck(b.u, DEFAULT_FEED, fakeUi({ download: true, restart: false }).ui);
    b.u.emit("update-available", { version: "0.2.0" });
    await tick();
    b.u.emit("update-downloaded", { version: "0.2.0" });
    await tick();
    expect(b.calls).not.toContain("install");
  });
  it("a version that is not a plain semver is never shown or offered", async () => {
    const { u } = fakeUpdater();
    const { ui, seen } = fakeUi({ download: true, restart: true });
    await runUpdateCheck(u, DEFAULT_FEED, ui);
    u.emit("update-available", { version: "<script>" });
    u.emit("update-available", {});
    await tick();
    expect(seen).toEqual([]);
  });
  it("an error after the person asked for the download → the manual download page; a failed check is quiet", async () => {
    const a = fakeUpdater();
    const ua = fakeUi({ download: true, restart: true });
    await runUpdateCheck(a.u, DEFAULT_FEED, ua.ui);
    a.u.emit("error", new Error("offline"));
    expect(ua.seen).toEqual([]);
    a.u.emit("update-available", { version: "0.2.0" });
    await tick();
    a.u.emit("error", new Error("code signature"));
    expect(ua.seen).toEqual(["ask-download:0.2.0", "failed"]);
  });
  it("a check that throws does not throw out of runUpdateCheck", async () => {
    const { u } = fakeUpdater();
    u.checkForUpdates = async () => {
      throw new Error("404 latest-mac.yml");
    };
    await expect(runUpdateCheck(u, DEFAULT_FEED, fakeUi({ download: false, restart: false }).ui)).resolves.toBeUndefined();
  });
});
