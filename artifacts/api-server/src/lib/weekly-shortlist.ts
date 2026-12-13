import { evaluateCrawlerEligibility } from "./crawler-eligibility.js";

export function selectWeeklyShortlist<
  T extends {
    title: string;
    description?: string | null;
    deadline?: Date | string | null;
    recommendation?: string | null;
  },
>(rankedTenders: T[]): { pursue: T[]; consider: T[] } {
  const eligible = rankedTenders.filter((tender) => {
    const result = evaluateCrawlerEligibility({
      title: tender.title,
      description: tender.description ?? tender.title,
      deadline: tender.deadline,
      recommendation: tender.recommendation ?? "SKIP",
    });
    if (result.eligible) return true;

    // Bonfire exposes a notice-specific URL before Cloudflare allows the
    // crawler to read its scope. An exact core-service title is useful in the
    // human review email, but remains blocked from automatic promotion.
    return (
      tender.recommendation !== "SKIP" &&
      result.contentQuality === "title_only" &&
      result.positiveSignals.length > 0 &&
      result.negativeSignals.length === 0
    );
  });
  const pursue = eligible
    .filter((tender) => tender.recommendation === "PURSUE")
    .slice(0, 3);
  const consider = eligible
    .filter((tender) => tender.recommendation === "CONSIDER")
    .slice(0, Math.max(0, 3 - pursue.length));
  return { pursue, consider };
}
