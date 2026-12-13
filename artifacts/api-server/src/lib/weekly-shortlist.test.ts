import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { selectWeeklyShortlist } from "./weekly-shortlist.js";

describe("selectWeeklyShortlist", () => {
  test("does not produce an email shortlist from SKIP-only discoveries", () => {
    const shortlist = selectWeeklyShortlist([
      {
        recommendation: "SKIP",
        title: "Road works",
        description: "Road works",
      },
      {
        recommendation: "SKIP",
        title: "Office furniture",
        description: "Office furniture",
      },
    ]);
    assert.equal(shortlist.pursue.length + shortlist.consider.length, 0);
  });

  test("caps the combined shortlist at three ranked leads", () => {
    const shortlist = selectWeeklyShortlist([
      {
        recommendation: "PURSUE",
        title: "A",
        description:
          "A public relations and media relations assignment with a complete scope of work, deliverables, timeline, reporting requirements, and evaluation criteria for the selected agency.",
      },
      {
        recommendation: "PURSUE",
        title: "B",
        description:
          "A digital marketing and content strategy assignment with a complete scope of work, deliverables, timeline, reporting requirements, and evaluation criteria for the selected agency.",
      },
      {
        recommendation: "CONSIDER",
        title: "C",
        description:
          "A brand strategy and graphic design assignment with a complete scope of work, deliverables, timeline, reporting requirements, and evaluation criteria for the selected agency.",
      },
      {
        recommendation: "CONSIDER",
        title: "D",
        description:
          "A communications strategy and content production assignment with a complete scope of work, deliverables, timeline, reporting requirements, and evaluation criteria for the selected agency.",
      },
    ]);
    assert.deepEqual(
      [...shortlist.pursue, ...shortlist.consider].map((item) => item.title),
      ["A", "B", "C"],
    );
  });

  test("excludes scored notices that fail the promotion eligibility gate", () => {
    const shortlist = selectWeeklyShortlist([
      {
        recommendation: "PURSUE",
        title: "Gender policy consultancy",
        description:
          "Review an institutional gender policy and develop an operational framework. The consultant will conduct interviews and prepare policy recommendations for the bank.",
      },
      {
        recommendation: "CONSIDER",
        title: "Supply of IT equipment",
        description:
          "Supply and delivery of computers, monitors, networking hardware and related equipment to public schools.",
      },
    ]);
    assert.equal(shortlist.pursue.length + shortlist.consider.length, 0);
  });

  test("includes an exact core-service title for human review without auto-promotion", () => {
    const shortlist = selectWeeklyShortlist([
      {
        recommendation: "CONSIDER",
        title: "Procurement of Communication Services for the PEU",
        description: "Procurement of Communication Services for the PEU",
        deadline: new Date(Date.now() + 21 * 86_400_000),
      },
    ]);
    assert.deepEqual(
      shortlist.consider.map((item) => item.title),
      ["Procurement of Communication Services for the PEU"],
    );
  });
});
