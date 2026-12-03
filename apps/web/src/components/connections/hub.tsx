import type { T } from "../../i18n/t";
import type { Tile, TileState } from "./hub-view";

// D-500: what is connected now, one state per part; D-873: shown on the settings overview's rows (the tiles are gone).
export const TILE_TONE: Record<TileState, string> = {
  ok: "border-ok/40 bg-ok-soft text-ok",
  empty: "border-line text-mute",
  attention: "border-warn/40 bg-warn-soft text-warn",
  optional: "border-line text-mute",
  unavailable: "border-line text-mute",
};

export function tileStatus(t: T, tile: Tile): string {
  if (tile.state === "attention" || tile.state === "unavailable" || tile.state === "optional") return t(`hub.state.${tile.state}`);
  if (tile.count === null) return t(`hub.state.${tile.state}`);
  return tile.count === 0 ? t("hub.state.empty") : t.n("hub.count", tile.count, { n: tile.count });
}
