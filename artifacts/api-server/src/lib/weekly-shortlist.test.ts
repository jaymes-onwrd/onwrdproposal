import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { selectWeeklyShortlist } from "./weekly-shortlist.js";

describe("selectWeeklyShortlist", () => {
  test("does not produce an email shortlist from SKIP-only discoveries", () => {
    const shortlist = selectWeeklyShortlist([
      { recommendation: "SKIP", title: "Road works" },
      { recommendation: "SKIP", title: "Office furniture" },
    ]);
    assert.equal(shortlist.pursue.length + shortlist.consider.length, 0);
  });

  test("caps the combined shortlist at three ranked leads", () => {
    const shortlist = selectWeeklyShortlist([
      { recommendation: "PURSUE", title: "A" },
      { recommendation: "PURSUE", title: "B" },
      { recommendation: "CONSIDER", title: "C" },
      { recommendation: "CONSIDER", title: "D" },
    ]);
    assert.deepEqual(
      [...shortlist.pursue, ...shortlist.consider].map((item) => item.title),
      ["A", "B", "C"],
    );
  });
});
