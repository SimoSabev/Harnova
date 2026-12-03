import type { Key, T } from "../i18n/t";
import { checkLabel } from "../lib/status";
import { detectorOf } from "../lib/presenting";
import type { ProjectFrame } from "../lib/server/project-frame";

// D-850 (night before NETIT, part C): the project's frame on the project page, readable from the back of a room — what
// it is, its rules (what each kind of task may touch, what no agent ever touches), the profile the agents get and when a
// task is done. Each part is a block the stage outlines (data-stage project-brief / -rules / -profile / -plan).
const TYPES = ["bugfix", "feature", "css", "docs", "free"] as const;
const typeName = (t: T, type: string) => ((TYPES as readonly string[]).includes(type) ? t(`presenting.type.${type}` as Key) : type);
const ROLE: Record<string, Key> = { planner: "job.role.planner", writer: "job.role.writer", advisor: "job.role.advisor", reviewer: "presenting.role.reviewer", lead: "presenting.role.lead" };
const SHOWN = 6;

function Block({ id, title, page, children }: { id: string; title: string; page: boolean; children: React.ReactNode }) {
  return (
    <div data-stage={id} className={`flex min-w-0 flex-col gap-2 rounded-[14px] border border-line bg-canvas ${page ? "p-4" : "p-5"}`}>
      <h4 className={`${page ? "text-base" : "text-lg"} font-semibold text-accent-text`}>{title}</h4>
      <div className={`flex flex-col gap-2 ${page ? "text-sm" : "text-base"} leading-relaxed`}>{children}</div>
    </div>
  );
}

function Chips({ xs }: { xs: readonly string[] }) {
  const more = xs.length - SHOWN;
  return (
    <span className="flex flex-wrap gap-1.5">
      {xs.slice(0, SHOWN).map((x) => <code key={x} className="rounded-[6px] bg-raised px-2 py-0.5 font-mono text-sm">{x}</code>)}
      {more > 0 && <span className="text-sm text-mute">+{more}</span>}
    </span>
  );
}

const None = ({ text }: { text: string }) => <p className="text-mute">{text}</p>;

// D-867: `page` is the everyday size on the project's own page; the room size (D-850) stays the default
export function ProjectFrameView({ frame, t, size = "room" }: { frame: ProjectFrame; t: T; size?: "room" | "page" }) {
  const { brief, rules, profile, done } = frame;
  const page = size === "page";
  return (
    <section aria-label={t("presenting.project.title")} className={`${page ? "" : "mt-5"} flex flex-col gap-3`}>
      <div>
        <h3 className={`${page ? "font-display text-lg" : "text-xl"} font-semibold`}>{t("presenting.project.title")}</h3>
        <p className={`${page ? "text-sm" : "text-base"} text-mute`}>{t("presenting.project.lead")}</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Block id="project-brief" page={page} title={t("presenting.project.brief")}>
          {brief ? (
            <>
              <p className={page ? "text-base" : "text-lg"}>{brief.product}</p>
              {brief.users.length > 0 && <p><span className="text-mute">{t("presenting.project.users")}: </span>{brief.users.join(" · ")}</p>}
              {brief.must_not_break.length > 0 && (
                <div>
                  <p className="text-mute">{t("presenting.project.keep")}</p>
                  <ul className="mt-1 list-disc pl-5">{brief.must_not_break.slice(0, SHOWN).map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
              )}
            </>
          ) : <None text={t("presenting.project.briefNone")} />}
        </Block>
        <Block id="project-rules" page={page} title={t("presenting.project.rules")}>
          {rules ? (
            <>
              <ul className="flex flex-col gap-1.5">
                {rules.allowed.map((a) => (
                  <li key={a.type} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="font-medium">{typeName(t, a.type)}:</span>
                    {a.paths.length === 1 && a.paths[0] === "**" ? <span>{t("presenting.project.everything")}</span> : <Chips xs={a.paths} />}
                  </li>
                ))}
              </ul>
              {rules.protected.length > 0 && (
                <div>
                  <p className="font-medium text-bad">{t("presenting.project.never")}</p>
                  <div className="mt-1"><Chips xs={rules.protected} /></div>
                </div>
              )}
              <p className="text-mute">{t("presenting.project.budget", { usd: rules.usd, min: rules.minutes })}</p>
            </>
          ) : <None text={t("presenting.project.rulesNone")} />}
        </Block>
        <Block id="project-profile" page={page} title={t("presenting.project.profile")}>
          {profile ? (
            <>
              <p className="text-ok">{t("presenting.project.profileVersion", { v: profile.version })}</p>
              {profile.tests && <p><span className="text-mute">{t("presenting.project.tests")}: </span><code className="rounded-[6px] bg-raised px-2 py-0.5 font-mono text-sm">{profile.tests}</code></p>}
              {profile.denied.length > 0 && <div><p className="text-mute">{t("presenting.project.denied")}</p><div className="mt-1"><Chips xs={profile.denied} /></div></div>}
              {profile.roles.length > 0 && <p><span className="text-mute">{t("presenting.project.helpers")}: </span>{profile.roles.map((r) => (ROLE[r.role] ? t(ROLE[r.role] as Key) : r.role)).join(" · ")}</p>}
            </>
          ) : <None text={t("presenting.project.profileNone")} />}
        </Block>
        <Block id="project-plan" page={page} title={t("presenting.project.plan")}>
          {done.length === 0 && !rules ? <None text={t("presenting.project.planNone")} /> : (
            <>
              {done.map((d) => (
                <div key={d.type}>
                  <p className="font-medium">{typeName(t, d.type)}</p>
                  <ul className="list-disc pl-5">{d.items.map((x, k) => <li key={k}>{"key" in x ? t(x.key) : x.text}</li>)}</ul>
                </div>
              ))}
              {rules && rules.checks.length > 0 && (
                <div>
                  <p className="text-mute">{t("presenting.project.planChecks")}</p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {rules.checks.map((c) => <li key={c} className="flex items-center gap-2"><span aria-hidden="true" className="sig-tick inline-block size-3 shrink-0 bg-ok" />{checkLabel(detectorOf(c), t.lang)}</li>)}
                  </ul>
                </div>
              )}
            </>
          )}
        </Block>
      </div>
    </section>
  );
}
