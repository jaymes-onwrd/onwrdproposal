import {
  TenderSourceAdapter,
  TenderOpportunity,
  safeFetch,
  stripHtml,
} from "./base-adapter.js";

export class CDBAdapter implements TenderSourceAdapter {
  adapterType = "cdb";

  async fetchOpportunities(): Promise<TenderOpportunity[]> {
    const results: TenderOpportunity[] = [];
    let successfulResponses = 0;
    let lastError: Error | undefined;

    const urls = [
      "https://www.caribank.org/work-with-us/procurement/procurement-notices",
      "https://www.caribank.org/work-with-us/procurement/general-procurement-notices",
    ];

    for (const url of urls) {
      try {
        const r = await safeFetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; TenderBot/1.0)",
            Accept: "text/html",
          },
        });
        if (!r.ok) {
          lastError = new Error(`CDB procurement returned ${r.status}`);
          continue;
        }
        const html = await r.text();
        if (html.length < 500) {
          lastError = new Error("CDB procurement returned an invalid page");
          continue;
        }
        successfulResponses++;

        const rowPattern = /<tr>([\s\S]*?)<\/tr>/gi;
        let match: RegExpExecArray | null;
        const seen = new Set<string>();

        while ((match = rowPattern.exec(html)) !== null) {
          const block = match[1];
          const link = block.match(
            /href="([^"]*\/procurement\/(?:general-)?procurement-notices\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
          );
          if (!link) continue;
          const href = link[1];
          const rawTitle = stripHtml(link[2], 300);
          if (!rawTitle || rawTitle.length < 10) continue;
          if (seen.has(rawTitle)) continue;
          seen.add(rawTitle);

          const fullUrl = href.startsWith("http")
            ? href
            : `https://www.caribank.org${href}`;
          const cells = [...block.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(
            (m) => stripHtml(m[1], 300),
          );
          const deadlineMatch = block.match(/<time[^>]+datetime="([^"]+)"/i);
          let detailText = "";
          try {
            const detail = await safeFetch(fullUrl, {
              headers: { Accept: "text/html" },
            });
            if (detail.ok) detailText = stripHtml(await detail.text(), 5000);
          } catch {
            /* list-page fields are still useful */
          }

          results.push({
            externalId: `cdb-${Buffer.from(rawTitle.slice(0, 40)).toString("base64").slice(0, 16)}`,
            title: rawTitle,
            organization: "Caribbean Development Bank",
            url: fullUrl,
            deadline: deadlineMatch ? new Date(deadlineMatch[1]) : undefined,
            description: detailText || `${rawTitle}. ${cells.join(". ")}`,
            rawText: detailText || undefined,
            country: cells[2] || "Caribbean",
            sector: cells[1] || "Development Finance",
            rawData: {
              procurementType: cells[3] ?? null,
              ...(detailText ? { extractedText: detailText } : {}),
            },
          });

          if (results.length >= 20) break;
        }

        if (results.length > 0) break;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }

    if (successfulResponses === 0) {
      throw lastError ?? new Error("CDB procurement did not respond");
    }
    return results;
  }
}
