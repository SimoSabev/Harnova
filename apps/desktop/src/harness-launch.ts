import path from "node:path";

// E9g A5 (D-376): where the harness lives and how the desktop starts it. In dev (`pnpm desktop`) it is the repo's built
// CLI (`pnpm desktop` builds it first), run by Electron's own Node like the installed app (D-380: the Node on PATH may be
// another major, e.g. Homebrew's 26, which `mandat local` refuses). In the installed app it is the bundle in the app's resources (resources/harness, the same
// layout as the repo: packages/*/dist, apps/web/.next, supabase/, docker/, fixtures/, node_modules) run by Electron's
// own Node (ELECTRON_RUN_AS_NODE=1): no pnpm, no Node install, no repo. Docker stays required (the CLI checks it).

export interface LaunchInput {
  /** app.isPackaged */
  packaged: boolean;
  /** process.resourcesPath */
  resourcesPath: string;
  /** the repo (dev only) */
  repoRoot: string;
  /** process.execPath: the Electron binary, a Node with ELECTRON_RUN_AS_NODE=1 (on macOS its helper runs the harness, D-794) */
  execPath: string;
  /** app.getPath("userData"): writable, unlike the app's resources */
  userData: string;
  platform: NodeJS.Platform;
  home: string;
  env: Record<string, string | undefined>;
  /** D-794: whether a file is there (fs.existsSync in main); without it the harness runs with execPath */
  exists?: (p: string) => boolean;
}

export interface HarnessLayout {
  packaged: boolean;
  /** the folder the CLI calls repoRoot (three levels up from packages/cli/dist/main.js) */
  root: string;
  cliMain: string;
  /** the harness profile folder; the desktop and the CLI must use the same one (grants, KEK, accounts) */
  mandatHome: string;
  icon: string;
  /** the menu bar / tray: on macOS a black template image (the system tints it, D-382), elsewhere the app icon */
  trayIcon: string;
  /** D-391: the Dock icon when started from the code on macOS (Electron.app's own icon otherwise); null when not needed */
  dockIcon: string | null;
}

export function harnessLayout(i: LaunchInput): HarnessLayout {
  const root = i.packaged ? path.join(i.resourcesPath, "harness") : i.repoRoot;
  // the resources are read-only (and signed later): the installed app keeps its profile in userData
  const fallback = i.packaged ? path.join(i.userData, "mandat") : path.join(i.repoRoot, ".mandat");
  const set = i.env.MANDAT_HOME;
  return {
    packaged: i.packaged,
    root,
    cliMain: path.join(root, "packages", "cli", "dist", "main.js"),
    mandatHome: path.resolve(set !== undefined && set !== "" ? set : fallback),
    icon: path.join(root, "apps", "web", "public", "icon-192.png"),
    trayIcon: path.join(root, "apps", "web", "public", i.platform === "darwin" ? "trayTemplate.png" : "icon-192.png"),
    dockIcon: i.platform === "darwin" && !i.packaged ? path.join(root, "apps", "web", "public", "icon-512.png") : null,
  };
}

/** D-794: Electron's helper next to the app's binary on macOS: Contents/Frameworks/<Name> Helper.app/Contents/MacOS/<Name> Helper. */
export function macNodeHelper(execPath: string): string {
  const name = path.posix.basename(execPath);
  const contents = path.posix.dirname(path.posix.dirname(execPath));
  return path.posix.join(contents, "Frameworks", `${name} Helper.app`, "Contents", "MacOS", `${name} Helper`);
}

/**
 * D-794: the Node that runs the harness (ELECTRON_RUN_AS_NODE=1). On macOS the Electron Helper, not the app's own binary:
 * Node's process.title (next-server sets it) checks the process into LaunchServices as an app of the bundle that holds
 * its binary. From Contents/MacOS that is org.mandat.harness itself, a second "Harnova" without an event loop, and
 * `quit app "Harnova"` or `open` reach it and fail with -600. The helper is its own bundle (….helper, LSUIElement).
 */
export function nodeExec(i: LaunchInput): string {
  if (i.platform !== "darwin") return i.execPath;
  const helper = macNodeHelper(i.execPath);
  return i.exists?.(helper) === true ? helper : i.execPath;
}

export interface SpawnSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

/**
 * A GUI app started from Finder/Dock gets a short PATH (/usr/bin:/bin:/usr/sbin:/sbin); docker lives elsewhere.
 * The usual install places are appended (never prepended: the person's own PATH wins).
 */
export function withToolPath(current: string | undefined, platform: NodeJS.Platform, home: string): string {
  const sep = platform === "win32" ? ";" : ":";
  const have = (current ?? "").split(sep).filter((p) => p !== "");
  const extra =
    platform === "darwin"
      ? ["/usr/local/bin", "/opt/homebrew/bin", "/Applications/Docker.app/Contents/Resources/bin", path.posix.join(home, ".docker", "bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
      : platform === "win32"
        ? []
        : ["/usr/local/bin", "/usr/bin", "/bin", "/snap/bin"];
  for (const p of extra) if (!have.includes(p)) have.push(p);
  return have.join(sep);
}

/**
 * How `local` is started. `base` is the env already cleaned of API keys (harnessEnv/childEnv); MANDAT_KEK may be in it.
 * MANDAT_DESKTOP_FAKE_HARNESS (a script; only in an unpackaged build) replaces the harness for the Electron e2e.
 */
export function harnessSpawn(i: LaunchInput, l: HarnessLayout, base: Record<string, string>): SpawnSpec {
  const fake = i.env.MANDAT_DESKTOP_FAKE_HARNESS;
  if (!i.packaged && fake !== undefined && fake !== "") {
    return { command: nodeExec(i), args: [path.resolve(fake)], cwd: i.repoRoot, env: { ...base, ELECTRON_RUN_AS_NODE: "1", MANDAT_HOME: l.mandatHome } };
  }
  if (!i.packaged) return { command: nodeExec(i), args: [l.cliMain, "local"], cwd: i.repoRoot, env: { ...base, ELECTRON_RUN_AS_NODE: "1" } };
  return {
    command: nodeExec(i),
    args: [l.cliMain, "local"],
    cwd: l.root,
    env: { ...base, ELECTRON_RUN_AS_NODE: "1", MANDAT_HOME: l.mandatHome, PATH: withToolPath(base.PATH, i.platform, i.home) },
  };
}

/** A one-off CLI run (apply): Electron's Node in dev and in the installed app (D-380). */
export function cliSpawn(i: LaunchInput, l: HarnessLayout, argv: string[], base: Record<string, string>): SpawnSpec {
  if (!i.packaged) return { command: nodeExec(i), args: [l.cliMain, ...argv], cwd: l.root, env: { ...base, ELECTRON_RUN_AS_NODE: "1" } };
  return {
    command: nodeExec(i),
    args: [l.cliMain, ...argv],
    cwd: l.root,
    env: { ...base, ELECTRON_RUN_AS_NODE: "1", MANDAT_HOME: l.mandatHome, PATH: withToolPath(base.PATH, i.platform, i.home) },
  };
}
