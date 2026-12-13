import {
  TenderSourceAdapter,
  TenderOpportunity,
  safeFetch,
  stripHtml,
} from "./base-adapter.js";

// Caribbean Tourism Organization — monitors destination marketing, tourism promotion,
// branding and comms work across the Caribbean region.
export class CTOAdapter implements TenderSourceAdapter {
  adapterType = "cto";

  async fetchOpportunities(): Promise<TenderOpportunity[]> {
    const results: TenderOpportunity[] = [];
    let successfulResponses = 0;
    let lastError: Error | undefined;

    const urls = [
      "https://www.caribtourism.com/procurement",
      "https://www.caribtourism.com/tenders",
      "https://www.caribtourism.com/news",
      "https://www.caribtourism.com/",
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
          lastError = new Error(`CTO returned ${r.status}`);
          continue;
        }
        const html = await r.text();
        if (html.length < 500) {
          lastError = new Error("CTO returned an invalid page");
          continue;
        }
        successfulResponses++;

        const linkPattern =
          /<a[^>]+href="([^"]*(?:procur|tender|rfp|bid|contract|consult|market|campaign|brand|tourism)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
        let match;
        const seen = new Set<string>();

        while ((match = linkPattern.exec(html)) !== null) {
          const href = match[1];
          const rawTitle = stripHtml(match[2], 200).trim();
          if (!rawTitle || rawTitle.length < 8) continue;
          if (seen.has(rawTitle)) continue;
          seen.add(rawTitle);

          const fullUrl = href.startsWith("http")
            ? href
            : `https://www.caribtourism.com${href}`;

          let detail = "";
          try {
            const detailResponse = await safeFetch(fullUrl, {
              headers: { Accept: "text/html" },
            });
            if (detailResponse.ok)
              detail = stripHtml(await detailResponse.text(), 5000);
          } catch {
            /* retain listing fields */
          }

          results.push({
            externalId: `cto-${Buffer.from(rawTitle.slice(0, 40)).toString("base64").slice(0, 16)}`,
            title: rawTitle,
            organization: "Caribbean Tourism Organization",
            url: fullUrl,
            description:
              detail ||
              `Caribbean Tourism Organization procurement notice: ${rawTitle}`,
            rawText: detail || undefined,
            country: "Caribbean",
            sector: "Tourism & Destination Marketing",
            rawData: {
              adapterContext:
                "CTO procurement: tourism destination marketing and communications for the Caribbean region.",
              ...(detail ? { extractedText: detail } : {}),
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
      throw lastError ?? new Error("CTO did not respond");
    }
    return results;
  }
}
