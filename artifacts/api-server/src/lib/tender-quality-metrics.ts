export interface TenderQualityMetricItem {
  recommendation?: string | null;
  status: string;
  opportunityId?: number | null;
  rawData?: unknown;
}

export function calculateTenderQualityMetrics(
  items: TenderQualityMetricItem[],
) {
  const actionable = items.filter((item) =>
    ["PURSUE", "CONSIDER"].includes(item.recommendation ?? ""),
  );
  // Deliberately ignore opportunityId: eligible discoveries are promoted
  // automatically, while "accepted" must remain a human decision.
  const accepted = actionable.filter((item) => item.status === "saved");
  const dismissed = items.filter((item) => item.status === "dismissed");
  const dismissalReasons: Record<string, number> = {};

  for (const item of dismissed) {
    const raw = item.rawData as {
      feedback?: { reason?: string | null };
    } | null;
    const reason = raw?.feedback?.reason ?? "unclassified";
    dismissalReasons[reason] = (dismissalReasons[reason] ?? 0) + 1;
  }

  return {
    discovered: items.length,
    actionable: actionable.length,
    accepted: accepted.length,
    dismissed: dismissed.length,
    acceptanceRate:
      actionable.length > 0
        ? Number((accepted.length / actionable.length).toFixed(3))
        : 0,
    acceptedPerWeek: Number((accepted.length / 4).toFixed(2)),
    dismissalReasons,
  };
}
