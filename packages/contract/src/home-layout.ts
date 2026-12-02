import { z } from "zod";

// D-827 (Simo 2.12.2026): Home is the person's own. Each block is shown or hidden, stands in the person's order, has a
// size (auto: the state decides; or small, medium, large) and a colour from a fixed palette (never a free CSS value);
// the whole page has a density and may fold an empty block to one line. Whole-layout presets start it; any edit makes
// it "custom". Kept per person and org on the server (public.home_layouts); the web parses it with this schema.

/** the blocks of Home: the next step, the tiles at a glance, what needs you, what runs, the projects, what is done */
export const HOME_WIDGETS = ["next", "pulse", "waiting", "running", "projects", "done"] as const;
export const HomeWidgetId = z.enum(HOME_WIDGETS);
export type HomeWidgetId = z.infer<typeof HomeWidgetId>;
export const HOME_SIZES = ["auto", "s", "m", "l"] as const;
export const HomeWidgetSize = z.enum(HOME_SIZES);
export type HomeWidgetSize = z.infer<typeof HomeWidgetSize>;
/** auto: the block's own state colour; the rest are the theme's tokens */
export const HOME_COLORS = ["auto", "accent", "amber", "blue", "cyan", "coral", "slate"] as const;
export const HomeWidgetColor = z.enum(HOME_COLORS);
export type HomeWidgetColor = z.infer<typeof HomeWidgetColor>;
export const HOME_DENSITIES = ["compact", "cozy", "roomy"] as const;
export const HomeDensity = z.enum(HOME_DENSITIES);
export type HomeDensity = z.infer<typeof HomeDensity>;
export const HOME_PRESETS = ["focus", "overview", "stage"] as const;
export const HomePresetId = z.enum(HOME_PRESETS);
export type HomePresetId = z.infer<typeof HomePresetId>;

export const HomeWidget = z.object({ id: HomeWidgetId, show: z.boolean(), size: HomeWidgetSize, color: HomeWidgetColor }).strict();
export type HomeWidget = z.infer<typeof HomeWidget>;

export const HomeLayout = z
  .object({
    v: z.literal(1),
    preset: z.enum([...HOME_PRESETS, "custom"]),
    density: HomeDensity,
    /** an empty block folds to one line instead of keeping its size */
    fold: z.boolean(),
    widgets: z.array(HomeWidget).min(1).max(HOME_WIDGETS.length),
  })
  .strict()
  .superRefine((l, ctx) => {
    if (new Set(l.widgets.map((w) => w.id)).size !== l.widgets.length) ctx.addIssue({ code: "custom", message: "a block twice", path: ["widgets"] });
  });
export type HomeLayout = z.infer<typeof HomeLayout>;

const w = (id: HomeWidgetId, show: boolean, size: HomeWidgetSize = "auto", color: HomeWidgetColor = "auto"): HomeWidget => ({ id, show, size, color });
const PRESETS: Record<HomePresetId, () => HomeLayout> = {
  /** the few things to do now, large */
  focus: () => ({ v: 1, preset: "focus", density: "cozy", fold: true, widgets: [w("next", true, "l"), w("waiting", true, "l"), w("running", true), w("pulse", false), w("projects", false), w("done", false)] }),
  /** everything, sized by the state */
  overview: () => ({ v: 1, preset: "overview", density: "cozy", fold: true, widgets: [w("next", true), w("pulse", true), w("waiting", true), w("running", true), w("projects", true), w("done", true)] }),
  /** the stage tour: the tiles, then the next step (both outlined by Nova), large and roomy */
  stage: () => ({ v: 1, preset: "stage", density: "roomy", fold: true, widgets: [w("pulse", true, "l"), w("next", true, "l"), w("waiting", true, "m"), w("running", true, "m"), w("projects", false), w("done", false)] }),
};

/** a fresh copy of a preset */
export function homePreset(id: HomePresetId): HomeLayout {
  return PRESETS[id]();
}
export const HOME_DEFAULT: HomeLayout = homePreset("overview");

/** a saved layout (any JSON) → a valid one: its blocks in its order, a block it does not know yet added hidden at the
 * end; anything that does not pass → the default */
export function parseHomeLayout(raw: unknown): HomeLayout {
  const p = HomeLayout.safeParse(raw);
  if (!p.success) return homePreset("overview");
  const have = new Set(p.data.widgets.map((x) => x.id));
  return { ...p.data, widgets: [...p.data.widgets, ...HOME_WIDGETS.filter((id) => !have.has(id)).map((id) => w(id, false))] };
}
