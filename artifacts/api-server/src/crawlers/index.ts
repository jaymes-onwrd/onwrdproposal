import { db } from "@workspace/db";
import {
  tenderSourcesTable,
  discoveredTendersTable,
  crawlerRunsTable,
  crawlerLockTable,
} from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { WorldBankAdapter } from "./world-bank.js";
import { UNGMAdapter } from "./ungm.js";
import { IDBAdapter } from "./idb.js";
import { CDBAdapter } from "./cdb.js";
import { BahamasGovAdapter } from "./bahamas-gov.js";
import { CTOAdapter } from "./cto.js";
import { CARICOMAdapter } from "./caricom.js";
import { EUCaribbeanAdapter } from "./eu-caribbean.js";
import { BarbadosBonfireAdapter, BahamasBonfireAdapter } from "./bonfire.js";
import {
  type TenderSourceAdapter,
  type TenderOpportunity,
} from "./base-adapter.js";
import { promoteDiscoveredTender } from "../lib/promote-discovered-tender.js";
import { evaluateCrawlerEligibility } from "../lib/crawler-eligibility.js";
import { scoreTender } from "../lib/scoring-rules.js";
import { loadActiveSearchTerms } from "../lib/search-profile-terms.js";

function getAdapter(adapterType: string): TenderSourceAdapter | null {
  switch (adapterType) {
    case "world_bank":
      return new WorldBankAdapter();
    case "ungm":
      return new UNGMAdapter();
    case "idb":
      return new IDBAdapter();
    case "cdb":
      return new CDBAdapter();
    case "bahamas_gov":
      return new BahamasGovAdapter();
    case "cto":
      return new CTOAdapter();
    case "caricom":
      return new CARICOMAdapter();
    case "eu_caribbean":
      return new EUCaribbeanAdapter();
    case "barbados_bonfire":
      return new BarbadosBonfireAdapter();
    case "bahamas_bonfire":
      return new BahamasBonfireAdapter();
    default:
      return null;
  }
}

// ── Shared scoring result type ──────────────────────────────────────────────
interface ScoringResult {
  fitScore: number;
  recommendation: string;
  reasoning: string;
  geographyScore: number;
  geoRegion: string;
  bahamasAdvantageScore: number;
  confidence: string;
}

type SearchTerms = { keywords: string[]; excludedKeywords: string[] };

function sharedScore(
  opp: TenderOpportunity,
  terms: SearchTerms,
): ScoringResult {
  const scored = scoreTender({
    title: opp.title,
    agency: opp.organization,
    category: opp.sector ?? "General",
    description: opp.description,
    deadline: opp.deadline ?? null,
    valueAmount: opp.valueAmount ?? null,
    rawText:
      opp.rawText ??
      (typeof opp.rawData?.extractedText === "string"
        ? opp.rawData.extractedText
        : typeof opp.rawData?.notice_text === "string"
          ? opp.rawData.notice_text
          : null),
    profileKeywords: terms.keywords,
    profileExcludedKeywords: terms.excludedKeywords,
  });
  const corpus = `${opp.title} ${opp.description} ${opp.sector ?? ""}`;
  const { geographyScore, geoRegion } = computeGeoScore(opp.country, corpus);
  const recommendation =
    scored.fitLevel === "strong"
      ? "PURSUE"
      : scored.fitLevel === "moderate"
        ? "CONSIDER"
        : "SKIP";
  return {
    fitScore: scored.fitScore,
    recommendation,
    reasoning: `${scored.reasoning} ${scored.flags.join("; ")}`,
    geographyScore,
    geoRegion,
    bahamasAdvantageScore: computeBahamasAdvantage(
      geographyScore,
      scored.fitScore,
    ),
    confidence:
      scored.completenessScore >= 75
        ? "HIGH"
        : scored.completenessScore >= 45
          ? "MEDIUM"
          : "LOW",
  };
}

// ── DB-backed crawl lock (prevents overlap across restarts & instances) ───────
const CRAWL_LOCK_KEY = "default";
const LOCK_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours — 2× max expected crawl duration
const INSTANCE_ID = randomUUID();

/** @internal Exported for testing only — prefer testing behaviour through runCrawler(). */
export async function acquireCrawlLock(): Promise<boolean> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + LOCK_TTL_MS);

  // Delete any expired lock first (atomic read-then-delete not needed; races
  // are resolved by the ON CONFLICT DO NOTHING in the insert below)
  await db
    .delete(crawlerLockTable)
    .where(
      sql`${crawlerLockTable.lockKey} = ${CRAWL_LOCK_KEY} AND ${crawlerLockTable.expiresAt} < ${now}`,
    );

  const result = await db
    .insert(crawlerLockTable)
    .values({
      lockKey: CRAWL_LOCK_KEY,
      acquiredAt: now,
      expiresAt,
      instanceId: INSTANCE_ID,
    })
    .onConflictDoNothing()
    .returning({ lockKey: crawlerLockTable.lockKey });

  return result.length > 0;
}

/** @internal Exported for testing only. */
export async function releaseCrawlLock(): Promise<void> {
  await db
    .delete(crawlerLockTable)
    .where(
      sql`${crawlerLockTable.lockKey} = ${CRAWL_LOCK_KEY} AND ${crawlerLockTable.instanceId} = ${INSTANCE_ID}`,
    );
}

export async function isCrawlRunning(): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .select({ expiresAt: crawlerLockTable.expiresAt })
    .from(crawlerLockTable)
    .where(
      sql`${crawlerLockTable.lockKey} = ${CRAWL_LOCK_KEY} AND ${crawlerLockTable.expiresAt} > ${now}`,
    );
  return rows.length > 0;
}

// ── Geography scoring ───────────────────────────────────────────────────────
function computeGeoScore(
  country?: string | null,
  contextText?: string,
): {
  geographyScore: number;
  geoRegion: string;
} {
  const text = [country ?? "", contextText ?? ""].join(" ").toLowerCase();

  const bahamasSignals = [
    "bahamas",
    "nassau",
    "freeport",
    "paradise island",
    "new providence",
    "grand bahama",
    "andros",
    "exuma",
    "eleuthera",
  ];
  const caribbeanSignals = [
    "caribbean",
    "caricom",
    "oecs",
    "west indies",
    "jamaica",
    "barbados",
    "trinidad",
    "tobago",
    "guyana",
    "belize",
    "suriname",
    "haiti",
    "dominican republic",
    "antigua",
    "barbuda",
    "st lucia",
    "st kitts",
    "nevis",
    "grenada",
    "dominica",
    "st vincent",
    "grenadines",
    "montserrat",
    "anguilla",
    "cayman",
    "turks and caicos",
    "aruba",
    "curacao",
    "sint maarten",
  ];
  const sidsSignals = [
    "small island developing",
    "sids",
    "pacific island",
    "maldives",
    "mauritius",
    "seychelles",
    "cape verde",
    "comoros",
    "fiji",
    "vanuatu",
    "samoa",
    "tonga",
    "kiribati",
    "micronesia",
    "atlantic caribbean",
  ];
  const latamSignals = [
    "latin america",
    "central america",
    "south america",
    "mexico",
    "colombia",
    "peru",
    "brazil",
    "ecuador",
    "bolivia",
    "paraguay",
    "uruguay",
    "argentina",
    "chile",
    "venezuela",
    "panama",
    "costa rica",
    "guatemala",
    "honduras",
    "el salvador",
    "nicaragua",
    "cuba",
    "puerto rico",
  ];

  for (const s of bahamasSignals) {
    if (text.includes(s)) return { geographyScore: 100, geoRegion: "bahamas" };
  }
  for (const s of caribbeanSignals) {
    if (text.includes(s)) return { geographyScore: 75, geoRegion: "caribbean" };
  }
  for (const s of sidsSignals) {
    if (text.includes(s)) return { geographyScore: 60, geoRegion: "sids" };
  }
  for (const s of latamSignals) {
    if (text.includes(s)) return { geographyScore: 35, geoRegion: "latam" };
  }
  return { geographyScore: 20, geoRegion: "global" };
}

// ── Bahamas advantage score ─────────────────────────────────────────────────
function computeBahamasAdvantage(
  geographyScore: number,
  rawSectorScore: number,
): number {
  const geoFactor = geographyScore / 100;
  const sectorFactor = Math.min(Math.max(rawSectorScore, 0), 100) / 100;
  return Math.round(
    Math.max(0, Math.min(100, (geoFactor * 0.65 + sectorFactor * 0.35) * 100)),
  );
}

// ── Rescore all existing items with keyword engine ──────────────────────────
export async function rescoreWithKeywords(): Promise<number> {
  const items = await db.select().from(discoveredTendersTable);
  const terms = await loadActiveSearchTerms(db);

  let count = 0;
  for (const item of items) {
    const opp: TenderOpportunity = {
      externalId: item.externalId ?? undefined,
      title: item.title,
      organization: item.organization,
      url: item.url ?? undefined,
      description: item.description,
      country: item.country ?? undefined,
      sector: item.sector ?? undefined,
      deadline: item.deadline ? new Date(item.deadline) : undefined,
      rawData:
        item.rawData && typeof item.rawData === "object"
          ? (item.rawData as Record<string, unknown>)
          : undefined,
    };
    const result = sharedScore(opp, terms);
    await db
      .update(discoveredTendersTable)
      .set({
        fitScore: result.fitScore,
        recommendation: result.recommendation,
        scoringReasoning: result.reasoning,
        geographyScore: result.geographyScore,
        geoRegion: result.geoRegion,
        bahamasAdvantageScore: result.bahamasAdvantageScore,
        confidence: result.confidence,
        updatedAt: new Date(),
      })
      .where(eq(discoveredTendersTable.id, item.id));
    count++;
  }
  return count;
}

// ── Main crawl runner ────────────────────────────────────────────────────────
export async function runCrawler(sourceId?: number): Promise<{
  total: number;
  newItems: number;
  sources: number;
  aiCallCount: number;
  aiFallbackCount: number;
  quotaErrorHit: boolean;
}> {
  // DB-backed overlap prevention — atomic across restarts and instances
  const acquired = await acquireCrawlLock();
  if (!acquired) {
    throw new Error(
      "A crawl is already in progress — skipping to prevent overlap.",
    );
  }

  const sources = sourceId
    ? await db
        .select()
        .from(tenderSourcesTable)
        .where(eq(tenderSourcesTable.id, sourceId))
    : await db
        .select()
        .from(tenderSourcesTable)
        .where(eq(tenderSourcesTable.active, true));
  const terms = await loadActiveSearchTerms(db);

  let totalFound = 0;
  let totalNew = 0;

  try {
    for (const source of sources) {
      const adapter = getAdapter(source.adapterType);
      if (!adapter) continue;

      const [run] = await db
        .insert(crawlerRunsTable)
        .values({
          sourceId: source.id,
          startedAt: new Date(),
          status: "running",
          aiProvider: null,
          aiModel: null,
        })
        .returning();

      try {
        const opportunities = await adapter.fetchOpportunities();
        totalFound += opportunities.length;

        let newCount = 0;

        for (const opp of opportunities) {
          // Deduplicate by externalId
          if (opp.externalId) {
            const existing = await db
              .select({ id: discoveredTendersTable.id })
              .from(discoveredTendersTable)
              .where(eq(discoveredTendersTable.externalId, opp.externalId));
            if (existing.length > 0) continue;
          }

          // Deduplicate by URL
          // URL-only de-duplication is a fallback for sources without stable
          // notice IDs. Portal feeds legitimately give every notice the same
          // listing URL, so applying both checks would retain only the first.
          if (opp.url && !opp.externalId) {
            const existingByUrl = await db
              .select({ id: discoveredTendersTable.id })
              .from(discoveredTendersTable)
              .where(eq(discoveredTendersTable.url, opp.url));
            if (existingByUrl.length > 0) continue;
          }

          const result = sharedScore(opp, terms);

          const [discovery] = await db
            .insert(discoveredTendersTable)
            .values({
              sourceId: source.id,
              externalId: opp.externalId ?? null,
              title: opp.title,
              organization: opp.organization,
              url: opp.url ?? null,
              deadline: opp.deadline ?? null,
              description: opp.description,
              country: opp.country ?? null,
              sector: opp.sector ?? null,
              valueAmount: opp.valueAmount ?? null,
              rawData: opp.rawData ?? null,
              status: "new",
              fitScore: result.fitScore,
              recommendation: result.recommendation,
              scoringReasoning: result.reasoning,
              geographyScore: result.geographyScore,
              geoRegion: result.geoRegion,
              bahamasAdvantageScore: result.bahamasAdvantageScore,
              confidence: result.confidence,
            })
            .returning({ id: discoveredTendersTable.id });

          // Promote only eligible discoveries to canonical Opportunities.
          // SKIP, boilerplate, title-only, and hard-negative-dominated records
          // are stored in discovered_tenders for human review but not promoted.
          const eligibility = evaluateCrawlerEligibility({
            title: opp.title,
            description: opp.description,
            recommendation: result.recommendation,
            deadline: opp.deadline,
          });

          if (eligibility.eligible) {
            try {
              const dest =
                eligibility.destination === "reviewing" ? "reviewing" : "new";
              await promoteDiscoveredTender(discovery.id, dest);
            } catch (promErr) {
              const msg =
                promErr instanceof Error ? promErr.message : String(promErr);
              console.warn(
                `[crawler] promote id=${discovery.id} failed: ${msg.slice(0, 80)}`,
              );
            }
          } else {
            const reason = eligibility.rejectionReasons[0] ?? "ineligible";
            console.log(
              `[crawler] id=${discovery.id} stored, not promoted (${reason})`,
            );
          }

          newCount++;
          totalNew++;
        }

        await db
          .update(crawlerRunsTable)
          .set({
            completedAt: new Date(),
            status: opportunities.length > 0 ? "success" : "empty",
            itemsFound: opportunities.length,
            itemsNew: newCount,
            aiCallCount: 0,
            aiFallbackCount: 0,
            aiQuotaError: false,
          })
          .where(eq(crawlerRunsTable.id, run.id));

        await db
          .update(tenderSourcesTable)
          .set({
            lastCheckedAt: new Date(),
            ...(opportunities.length > 0 ? { lastSuccessAt: new Date() } : {}),
            itemsFoundCount: source.itemsFoundCount + newCount,
            updatedAt: new Date(),
          })
          .where(eq(tenderSourcesTable.id, source.id));
      } catch (err) {
        await db
          .update(crawlerRunsTable)
          .set({
            completedAt: new Date(),
            status: "failed",
            errorMessage: String(err instanceof Error ? err.message : err),
            aiCallCount: 0,
            aiFallbackCount: 0,
            aiQuotaError: false,
          })
          .where(eq(crawlerRunsTable.id, run.id));

        await db
          .update(tenderSourcesTable)
          .set({
            lastCheckedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(tenderSourcesTable.id, source.id));
      }
    }
  } finally {
    await releaseCrawlLock();
  }

  return {
    total: totalFound,
    newItems: totalNew,
    sources: sources.length,
    aiCallCount: 0,
    aiFallbackCount: 0,
    quotaErrorHit: false,
  };
}

// ── Seed default sources ─────────────────────────────────────────────────────
export async function seedDefaultSources(): Promise<void> {
  const existing = await db.select().from(tenderSourcesTable);
  if (existing.length > 0) {
    const canonicalMetadata: Record<string, { name: string; url: string }> = {
      world_bank: {
        name: "World Bank Procurement",
        url: "https://search.worldbank.org/api/v2/procnotices",
      },
      ungm: {
        name: "UNDP Procurement Notices",
        url: "https://procurement-notices.undp.org/",
      },
      cdb: {
        name: "Caribbean Development Bank",
        url: "https://www.caribank.org/work-with-us/procurement/procurement-notices",
      },
      caricom: {
        name: "CARICOM Secretariat",
        url: "https://caricom.org/procurement-notices",
      },
      barbados_bonfire: {
        name: "Barbados Government Procurement",
        url: "https://gov-bb.bonfirehub.com/portal/?tab=openOpportunities",
      },
      bahamas_bonfire: {
        name: "Bahamas eProcurement",
        url: "https://bahamas.bonfirehub.com/portal/?tab=openOpportunities",
      },
    };

    // Retire sources that are not opportunity feeds. Keep their rows for run
    // history; the health view makes the disabled state explicit.
    for (const source of existing) {
      if (
        ["bahamas_gov", "idb"].includes(source.adapterType) &&
        source.active
      ) {
        await db
          .update(tenderSourcesTable)
          .set({ active: false, updatedAt: new Date() })
          .where(eq(tenderSourcesTable.id, source.id));
      }
      const metadata = canonicalMetadata[source.adapterType];
      if (
        metadata &&
        (source.name !== metadata.name || source.url !== metadata.url)
      ) {
        await db
          .update(tenderSourcesTable)
          .set({ ...metadata, updatedAt: new Date() })
          .where(eq(tenderSourcesTable.id, source.id));
      }
    }
    const existingTypes = new Set(existing.map((s) => s.adapterType));
    const newSources = [
      {
        name: "Caribbean Tourism Organization",
        sourceType: "regional",
        url: "https://www.caribtourism.com/",
        adapterType: "cto",
      },
      {
        name: "CARICOM Secretariat",
        sourceType: "regional",
        url: "https://caricom.org/",
        adapterType: "caricom",
      },
      {
        name: "EU Caribbean Development Fund",
        sourceType: "development_fund",
        url: "https://www.cariforum.org/",
        adapterType: "eu_caribbean",
      },
      {
        name: "Barbados Government Procurement",
        sourceType: "government",
        url: "https://gov-bb.bonfirehub.com/portal/?tab=openOpportunities",
        adapterType: "barbados_bonfire",
      },
      {
        name: "Bahamas eProcurement",
        sourceType: "government",
        url: "https://bahamas.bonfirehub.com/portal/?tab=openOpportunities",
        adapterType: "bahamas_bonfire",
      },
    ];
    for (const s of newSources) {
      if (!existingTypes.has(s.adapterType)) {
        await db.insert(tenderSourcesTable).values({ ...s, active: true });
      }
    }
    return;
  }

  const defaults = [
    {
      name: "World Bank Procurement",
      sourceType: "development_bank",
      url: "https://search.worldbank.org/api/v2/procnotices",
      adapterType: "world_bank",
    },
    {
      name: "UNDP Procurement Notices",
      sourceType: "un",
      url: "https://procurement-notices.undp.org/",
      adapterType: "ungm",
    },
    {
      name: "Inter-American Development Bank (projects — disabled)",
      sourceType: "development_bank",
      url: "https://www.iadb.org/en/projects/all",
      adapterType: "idb",
      active: false,
    },
    {
      name: "Caribbean Development Bank",
      sourceType: "development_bank",
      url: "https://www.caribank.org/work-with-us/procurement/procurement-notices",
      adapterType: "cdb",
    },
    {
      name: "Bahamas eProcurement",
      sourceType: "government",
      url: "https://bahamas.bonfirehub.com/portal/?tab=openOpportunities",
      adapterType: "bahamas_bonfire",
    },
    {
      name: "Barbados Government Procurement",
      sourceType: "government",
      url: "https://gov-bb.bonfirehub.com/portal/?tab=openOpportunities",
      adapterType: "barbados_bonfire",
    },
    {
      name: "Caribbean Tourism Organization",
      sourceType: "regional",
      url: "https://www.caribtourism.com/",
      adapterType: "cto",
    },
    {
      name: "CARICOM Secretariat",
      sourceType: "regional",
      url: "https://caricom.org/",
      adapterType: "caricom",
    },
    {
      name: "EU Caribbean Development Fund",
      sourceType: "development_fund",
      url: "https://www.cariforum.org/",
      adapterType: "eu_caribbean",
    },
  ];

  for (const s of defaults) {
    await db
      .insert(tenderSourcesTable)
      .values({ ...s, active: s.active ?? true });
  }
}

// ── Seed default search profiles ─────────────────────────────────────────────
export async function seedDefaultSearchProfiles(): Promise<void> {
  const { tenderSearchProfilesTable } = await import("@workspace/db");
  const existing = await db.select().from(tenderSearchProfilesTable);
  if (existing.length > 0) return;

  const profiles = [
    {
      name: "Communications & Marketing",
      description: "Core ONWRD practice area",
      keywords: JSON.stringify([
        "communications",
        "communication services",
        "marketing",
        "campaign",
        "branding",
        "media",
        "public awareness",
        "digital engagement",
        "stakeholder engagement",
        "creative",
        "content",
      ]),
      excludedKeywords: JSON.stringify([]),
    },
    {
      name: "Development Sector",
      description: "NGO/multilateral comms work",
      keywords: JSON.stringify([
        "community engagement",
        "behavior change",
        "knowledge dissemination",
        "capacity building",
        "social impact",
        "awareness campaign",
      ]),
      excludedKeywords: JSON.stringify([]),
    },
    {
      name: "Tourism & Destination",
      description: "Tourism marketing opportunities",
      keywords: JSON.stringify([
        "destination marketing",
        "tourism",
        "visitor experience",
        "brand strategy",
        "promotion",
        "hospitality",
      ]),
      excludedKeywords: JSON.stringify([]),
    },
    {
      name: "Bahamas & Caribbean",
      description: "Geo-priority opportunities",
      keywords: JSON.stringify([
        "bahamas",
        "caribbean",
        "caricom",
        "oecs",
        "cdb",
        "cto",
      ]),
      excludedKeywords: JSON.stringify([]),
    },
  ];

  for (const p of profiles) {
    await db.insert(tenderSearchProfilesTable).values(p);
  }
}
