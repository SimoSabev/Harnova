"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AddProjectReply } from "@mandat/contract";
import { useT } from "../i18n/client";
import type { Key } from "../i18n/t";
import { postJson } from "../lib/client/api";
import { FolderPicker } from "./folder-picker";
import { btn, card, input, label } from "./ui";

const ERR: Record<string, Key> = {
  not_a_folder: "add.err.not_a_folder",
  not_git: "add.err.not_git",
  no_commits: "add.err.no_commits",
  inside_home: "add.err.inside_home",
  failed: "add.err.failed",
  keys_unavailable: "add.err.unavailable",
  control_unavailable: "add.err.unavailable",
  bad_path: "add.err.bad_path",
  bad_url: "add.err.bad_url",
  unreachable: "add.err.unreachable",
  queued: "add.err.queued",
};

/** D-911: the online web marks its body (layout.tsx); there a project comes from its public git address, not a folder */
export const isOnlineWeb = (): boolean => typeof document !== "undefined" && document.body.dataset.online === "1";

// D-388: "Add project" in a browser — a git folder on this computer, picked from the found projects or the folder
// navigator (folder-picker.tsx), or its full path typed; `mandat local` makes its own mirror of it, adds the project and
// starts the rules scan. With `path` (the desktop app, after the folder was granted)
// it registers that folder at once.
/** D-557: the agent (and model) the project interview runs on */
export interface Interview { agent: string; model: string | null }
/** D-626: the project the form added (or found already added) — the chat box selects it and stays where it is */
export interface AddedProject { id: string; full_name: string }

export function AddProjectForm({ path: given, interview = null, onAdded, byUrl = false }: { path?: string; interview?: Interview | null; onAdded?: (p: AddedProject) => void; /** D-911: the online web — a git address instead of a folder */ byUrl?: boolean }) {
  const t = useT();
  const router = useRouter();
  const [path, setPath] = useState(given ?? "");
  // D-918: a private GitHub repository — the person's token, sent with this one request and kept nowhere
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ name: string; created: boolean; repo: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const add = async (p: string) => {
    setBusy(true);
    setErr(null);
    const r = await postJson("/api/repos", byUrl ? { url: p.trim(), ...(token.trim() ? { token: token.trim() } : {}) } : { path: p.trim() });
    setBusy(false);
    const reply = AddProjectReply.safeParse(r.body);
    if (r.status === 200 && reply.success && reply.data.ok) {
      // D-626: from the chat box — select it there; its interview opens there when work on it starts (D-600)
      if (onAdded) return void onAdded({ id: reply.data.repo_id, full_name: reply.data.full_name });
      setDone({ name: reply.data.full_name, created: reply.data.created, repo: reply.data.repo_id });
      // D-600: the interview is required for every project — a new project goes straight into it
      if (reply.data.created && interview) return void startInterview(reply.data.repo_id);
      router.refresh();
      return;
    }
    const code = reply.success && !reply.data.ok ? reply.data.error : typeof r.body.error === "string" ? r.body.error : "failed";
    // by address, a refused body is a bad address or a bad token, never a folder path
    if (byUrl && code === "bad_path") return void setErr(t(token.trim() ? "add.err.bad_token" : "add.err.bad_url"));
    setErr(t(ERR[code] ?? "add.err.failed"));
  };
  // D-557: before any task, the harness gets to know the whole project in an interview
  const startInterview = async (repo: string) => {
    if (!interview) return;
    setBusy(true);
    setErr(null);
    const r = await postJson("/api/conversations", { text: t("project.interview.first"), agent: interview.agent, ...(interview.model ? { model: interview.model } : {}), repo, purpose: "project" });
    setBusy(false);
    if (r.status === 201 && typeof r.body.id === "string") {
      router.push(`/?chat=${r.body.id}`);
      return;
    }
    setErr(t("project.interview.failed"));
  };
  const once = useRef(false);
  useEffect(() => {
    if (given && !once.current) {
      once.current = true;
      void add(given);
    }
  }, [given]);

  return (
    <section aria-labelledby="reg-h" className={`${card} mt-6 p-5`}>
      <h2 id="reg-h" className="sr-only">{t("add.title")}</h2>
      {!given && !byUrl && <FolderPicker busy={busy} onAdd={(p) => void add(p)} />}
      {!given && byUrl && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => (e.preventDefault(), void add(path))} aria-labelledby="url-h">
          <h3 id="url-h" className={`${label} w-full`}>{t("add.url.title")}</h3>
          <label className="min-w-0 flex-1">
            <span className="text-sm font-medium">{t("add.url.label")}</span>
            <input className={`${input} mt-1 font-mono`} type="url" inputMode="url" value={path} onChange={(e) => setPath(e.target.value)} placeholder="https://github.com/owner/repo" spellCheck={false} autoComplete="off" required aria-describedby="url-hint" />
            <span id="url-hint" className="mt-1 block text-xs text-mute">{t("add.url.hint")}</span>
          </label>
          <label className="w-full">
            <span className="text-sm font-medium">{t("add.url.token")}</span>
            <input className={`${input} mt-1 font-mono`} type="password" value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} autoComplete="off" aria-describedby="token-hint" data-testid="add-url-token" />
            <span id="token-hint" className="mt-1 block text-xs text-mute">{t("add.url.tokenHint")}</span>
          </label>
          <button type="submit" className={btn.primary} disabled={busy || path.trim() === ""}>{busy ? t("add.registering") : t("add.register")}</button>
        </form>
      )}
      {!given && !byUrl && (
        <form className="mt-6 flex flex-wrap items-end gap-3 border-t border-line pt-5" onSubmit={(e) => (e.preventDefault(), void add(path))} aria-labelledby="type-h">
          <h3 id="type-h" className={`${label} w-full`}>{t("add.orType")}</h3>
          <label className="min-w-0 flex-1">
            <span className="text-sm font-medium">{t("add.pathLabel")}</span>
            <input className={`${input} mt-1 font-mono`} value={path} onChange={(e) => setPath(e.target.value)} placeholder={t("add.pathPlaceholder")} spellCheck={false} autoComplete="off" required />
          </label>
          <button type="submit" className={btn.primary} disabled={busy || path.trim() === ""}>{busy ? t("add.registering") : t("add.register")}</button>
        </form>
      )}
      {given && busy && <p role="status" className="text-sm text-mute">{t("add.registering")}</p>}
      {done && (
        <div role="status" className="space-y-2 text-sm">
          <p className="text-ok">{t(done.created ? "add.done" : "add.exists", { name: done.name })}</p>
          <p className="text-mute">{t("project.interview.why")}</p>
          <div className="flex flex-wrap gap-3">
            {interview && <button type="button" className={btn.primary} disabled={busy} onClick={() => void startInterview(done.repo)}>{t("project.interview.start")}</button>}
            <Link href="/harness" className={btn.secondary}>{t("add.openProjects")}</Link>
          </div>
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-sm text-bad">{err}</p>}
    </section>
  );
}
