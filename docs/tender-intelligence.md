# Tender intelligence operating model

## Outcome

The system's service-level objective is at least one human-accepted, agency-eligible RFP lead per week. Raw notices and model-labelled opportunities are diagnostic inputs, not success metrics.

The 28-day scorecard is exposed at `GET /api/tender-intelligence/quality-metrics` and in Tender Intelligence settings:

- actionable notices (PURSUE or CONSIDER)
- accepted notices (saved or promoted)
- accepted leads per week
- acceptance rate and structured dismissal reasons

## Pipeline

1. Source adapters collect public notices and preserve source URLs and raw fields.
2. The canonical deterministic scorer uses ONWRD service fit, geography, brief completeness, deadline risk, and active Search Profile terms.
3. Eligibility checks keep expired, title-only, hard-negative, job, and individual-consultant notices out of the proposal workspace.
4. Human actions record acceptance or a dismissal reason so recurring false positives can be removed at the profile or adapter level.
5. A Monday brief sends no more than the three strongest new notices, with score reasoning, geography, deadline, and the direct source link.

Proposal drafting remains downstream and unchanged.

## Source reliability

`GET /api/tender-intelligence/health` reports each source as healthy, empty, stale, failed, or disabled. An empty response is not counted as a successful crawl.

The initial reliable-source set prioritizes:

- World Bank procurement notices (using the actual submission deadline and excluding awards)
- Government of Barbados Bonfire portal
- Government of The Bahamas Bonfire portal
- Caribbean Development Bank procurement notices
- UNDP, CARICOM, CTO, and EU-Caribbean pages with detail-page enrichment

The IDB projects page is disabled because projects are not procurement opportunities. It should only be re-enabled when an official opportunity-level feed or stable notice endpoint is implemented and covered by a fixture test.

## Weekly review

Review the scorecard and dismissals once a week. If accepted leads per week is below one:

1. fix failed or stale high-yield sources before expanding coverage;
2. inspect unclassified dismissals and add a reason;
3. tune Search Profile terms for recurring service-fit errors;
4. add a source only when it has demonstrable opportunity supply and a regression fixture.

Do not optimize for notice volume. Optimize for accepted, still-open opportunities that ONWRD can bid as a firm.
