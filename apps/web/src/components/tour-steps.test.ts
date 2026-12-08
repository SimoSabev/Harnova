import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { translator } from "../i18n/t";
import { TourSteps } from "./tour-steps";

// D-1053 (design concept "Дневник"): how Harnova works is a sequence, so it is one numbered line from top to bottom,
// not four equal cards.
describe("TourSteps (D-1053)", () => {
  const html = renderToStaticMarkup(createElement(TourSteps, { t: translator("en") }));
  it("is one ordered list with the four steps in order", () => {
    expect(html.match(/<ol/g)).toHaveLength(1);
    const at = ["project", "task", "sandbox", "verdict"].map((k) => html.indexOf(translator("en")(`welcome.tour.${k}.title` as "welcome.tour.task.title")));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("numbers the steps for the eye only: the list already numbers them for a screen reader", () => {
    expect([...html.matchAll(/<span aria-hidden="true"[^>]*>(\d)<\/span>/g)].map((m) => m[1])).toEqual(["1", "2", "3", "4"]);
  });
});
