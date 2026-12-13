import {
  TenderSourceAdapter,
  TenderOpportunity,
  safeFetch,
  stripHtml,
} from "./base-adapter.js";

// Replaces the non-functional UNGM scraper with UNDP Procurement Notices,
// which has server-rendered HTML and notice listings accessible without JS.
export class UNGMAdapter implements TenderSourceAdapter {
  adapterType = "ungm";

  async fetchOpportunities(): Promise<TenderOpportunity[]> {
    const results: TenderOpportunity[] = [];

    try {
      const r = await safeFetch("https://procurement-notices.undp.org/", {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; TenderBot/1.0)",
          Accept: "text/html",
        },
      });
      if (!r.ok) throw new Error(`UNDP procurement returned ${r.status}`);

      const html = await r.text();

      // Extract notice links: href="view_notice.cfm?notice_id=XXXXX"
      const linkPattern =
        /<a[^>]+href="(view_notice\.cfm\?notice_id=(\d+))"[^>]*>([\s\S]*?)<\/a>/gi;
      let match;
      const seen = new Set<string>();

      while ((match = linkPattern.exec(html)) !== null) {
        const path = match[1];
        const noticeId = match[2];
        // Strip leading "Title" label that appears in UNDP table cells
        const rawTitle = stripHtml(match[3], 250)
          .replace(/^Title\s+/i, "")
          .trim();

        if (!noticeId || !rawTitle || rawTitle.length < 8) continue;
        if (seen.has(noticeId)) continue;
        seen.add(noticeId);

        // Detect Caribbean/Bahamas mentions in the title for geographic scoring boost
        const titleLower = rawTitle.toLowerCase();
        const country = titleLower.includes("bahamas")
          ? "Bahamas"
          : titleLower.includes("caribbean")
            ? "Caribbean"
            : titleLower.includes("jamaica")
              ? "Jamaica"
              : titleLower.includes("barbados")
                ? "Barbados"
                : titleLower.includes("trinidad")
                  ? "Trinidad and Tobago"
                  : titleLower.includes("guyana")
                    ? "Guyana"
                    : titleLower.includes("belize")
                      ? "Belize"
                      : "International";

        const fullUrl = `https://procurement-notices.undp.org/${path}`;
        let detail = "";
        try {
          const detailResponse = await safeFetch(fullUrl, {
            headers: { Accept: "text/html" },
          });
          if (detailResponse.ok)
            detail = stripHtml(await detailResponse.text(), 5000);
        } catch {
          /* retain the listing item */
        }

        results.push({
          externalId: `undp-${noticeId}`,
          title: rawTitle,
          organization: "UNDP",
          url: fullUrl,
          description: detail || `UNDP procurement notice: ${rawTitle}`,
          rawText: detail || undefined,
          country,
          sector: "United Nations",
          rawData: detail ? { extractedText: detail } : undefined,
        });

        if (results.length >= 30) break;
      }
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }

    return results;
  }
}
