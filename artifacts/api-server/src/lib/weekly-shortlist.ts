export function selectWeeklyShortlist<
  T extends { recommendation?: string | null },
>(rankedTenders: T[]): { pursue: T[]; consider: T[] } {
  const pursue = rankedTenders
    .filter((tender) => tender.recommendation === "PURSUE")
    .slice(0, 3);
  const consider = rankedTenders
    .filter((tender) => tender.recommendation === "CONSIDER")
    .slice(0, Math.max(0, 3 - pursue.length));
  return { pursue, consider };
}
