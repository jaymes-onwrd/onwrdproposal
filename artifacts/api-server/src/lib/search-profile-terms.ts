import { tenderSearchProfilesTable } from "@workspace/db";
import { eq } from "drizzle-orm";

type SelectExecutor = {
  select: (...args: any[]) => any;
};

function parseTerms(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed
          .map(String)
          .map((term) => term.trim())
          .filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export async function loadActiveSearchTerms(executor: SelectExecutor): Promise<{
  keywords: string[];
  excludedKeywords: string[];
}> {
  const profiles = (await executor
    .select()
    .from(tenderSearchProfilesTable)
    .where(eq(tenderSearchProfilesTable.active, true))) as Array<{
    keywords: string;
    excludedKeywords: string;
  }>;

  return {
    keywords: [
      ...new Set<string>(profiles.flatMap((p) => parseTerms(p.keywords))),
    ],
    excludedKeywords: [
      ...new Set<string>(
        profiles.flatMap((p) => parseTerms(p.excludedKeywords)),
      ),
    ],
  };
}
