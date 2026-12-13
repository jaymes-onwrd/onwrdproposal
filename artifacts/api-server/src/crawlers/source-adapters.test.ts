import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { BarbadosBonfireAdapter } from "./bonfire.js";
import { WorldBankAdapter } from "./world-bank.js";
import { CDBAdapter } from "./cdb.js";
import { scoreTender, FIT_THRESHOLDS } from "../lib/scoring-rules.js";
import { evaluateCrawlerEligibility } from "../lib/crawler-eligibility.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("WorldBankAdapter", () => {
  test("uses the actual deadline, excludes awards, and prefers the assignment title", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          procnotices: [
            {
              id: "OP-GOOD",
              notice_type: "Request for Expressions of Interest",
              project_name: "Coastal resilience programme",
              bid_description: "Procurement of communication services",
              project_ctry_name: "Barbados",
              submission_date: "2026-12-08T00:00:00Z",
              submission_deadline_date: "2027-01-04T03:30:00Z",
              notice_text:
                "<p>Public relations, media relations and graphic design services.</p>",
            },
            {
              id: "OP-AWARD",
              notice_type: "Contract Award",
              project_name: "Awarded work",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch;

    const items = await new WorldBankAdapter().fetchOpportunities();
    assert.equal(items.length, 1);
    assert.equal(items[0].title, "Procurement of communication services");
    assert.equal(items[0].deadline?.toISOString(), "2027-01-04T03:30:00.000Z");
    assert.match(items[0].description, /public relations/i);
  });
});

describe("BarbadosBonfireAdapter", () => {
  test("normalizes Bonfire metadata without inventing scope", async () => {
    let call = 0;
    globalThis.fetch = (async () => {
      call++;
      if (call === 1) return new Response("<html></html>", { status: 200 });
      return new Response(
        JSON.stringify({
          success: 1,
          payload: {
            projects: {
              "266021": {
                ProjectID: "266021",
                ReferenceID: "IDBCRSICZM-EOI04",
                ProjectName:
                  "Request for Expressions of Interest: Procurement of Communication Services for the PEU, CZMU",
                DateClose: "2027-01-04 03:30:00",
                DepartmentID: "7570",
              },
            },
            departments: {
              "7570": { DepartmentName: "PEU - Coastal Zone Management Unit" },
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const items = await new BarbadosBonfireAdapter().fetchOpportunities();
    assert.equal(items.length, 1);
    assert.equal(items[0].country, "Barbados");
    assert.equal(items[0].externalId, "barbados_bonfire-266021");
    assert.equal(items[0].description, items[0].title);
    assert.equal(items[0].rawText, undefined);
    assert.equal(
      items[0].url,
      "https://gov-bb.bonfirehub.com/opportunities/266021",
    );

    const futureDeadline = new Date(Date.now() + 30 * 86_400_000);

    const score = scoreTender({
      title: items[0].title,
      agency: items[0].organization,
      category: items[0].sector ?? "General",
      description: items[0].description,
      deadline: futureDeadline,
      profileKeywords: ["communications", "communication services"],
    });
    assert.ok(
      score.fitScore >= FIT_THRESHOLDS.moderate,
      `expected viable score, got ${score.fitScore}`,
    );
    const eligibility = evaluateCrawlerEligibility({
      title: items[0].title,
      description: items[0].description,
      recommendation: score.fitLevel === "strong" ? "PURSUE" : "CONSIDER",
      deadline: futureDeadline,
    });
    assert.equal(eligibility.eligible, false);
    assert.equal(eligibility.contentQuality, "title_only");
  });
});

describe("source failure reporting", () => {
  test("CDB throws when every official endpoint fails", async () => {
    globalThis.fetch = (async () =>
      new Response("unavailable", { status: 503 })) as typeof fetch;
    await assert.rejects(
      () => new CDBAdapter().fetchOpportunities(),
      /CDB procurement returned 503/,
    );
  });
});
