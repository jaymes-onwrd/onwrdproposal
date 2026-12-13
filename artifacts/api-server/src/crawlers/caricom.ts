import {
  TenderSourceAdapter,
  TenderOpportunity,
  safeFetch,
  stripHtml,
} from "./base-adapter.js";

// CARICOM Secretariat — monitors regional communications, public awareness,
// stakeholder engagement and policy communications across the Caribbean Community.
export class CARICOMAdapter implements TenderSourceAdapter {
  adapterType = "caricom";

  async fetchOpportunities(): Promise<TenderOpportunity[]> {
    const results: TenderOpportunity[] = [];
    let successfulResponses = 0;

    const urls = [
      "https://caricom.org/procurement-notices",
      "https://caricom.org/procurement",
      "https://caricom.org/tenders",
      "https://caricom.org/news-and-media",
      "https://caricom.org/",
    ];

    let lastError: Error | undefined;
    for (const url of urls) {
      try {
        const r = await safeFetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; TenderBot/1.0)",
            Accept: "text/html",
          },
        });
        if (!r.ok) {
          lastError = new Error(`CARICOM returned ${r.status}`);
          continue;
        }
        const html = await r.text();
        if (html.length < 500) {
          lastError = new Error("CARICOM returned an invalid page");
          continue;
        }
        successfulResponses++;

        const linkPattern =
          /<a[^>]+href="([^"]*(?:procur|tender|rfp|bid|consult|communic|campaign|awareness|engagement)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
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
            : `https://caricom.org${href}`;

          let detail = "";
          try {
            const detailResponse = await safeFetch(fullUrl, {
              headers: {
                "User-Agent": "Mozilla/5.0 (compatible; TenderBot/1.0)",
                Accept: "text/html",
              },
            });
            if (detailResponse.ok)
              detail = stripHtml(await detailResponse.text(), 5000);
          } catch {
            // Preserve the listing item; health reporting will still expose a fully failed source.
          }

          results.push({
            externalId: `caricom-${Buffer.from(rawTitle.slice(0, 40)).toString("base64").slice(0, 16)}`,
            title: rawTitle,
            organization: "CARICOM Secretariat",
            url: fullUrl,
            description:
              detail || `CARICOM Secretariat procurement notice: ${rawTitle}`,
            rawText: detail || undefined,
            country: "Caribbean",
            sector: "Government & Public Communications",
            rawData: {
              adapterContext:
                "CARICOM procurement: regional Caribbean Community communications and public awareness work.",
              ...(detail ? { extractedText: detail } : {}),
            },
          });

          if (results.length >= 15) break;
        }

        if (results.length > 0) break;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }

    if (successfulResponses === 0) {
      throw lastError ?? new Error("CARICOM did not respond");
    }
    return results;
  }
}
