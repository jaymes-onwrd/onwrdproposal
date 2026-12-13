import {
  TenderSourceAdapter,
  TenderOpportunity,
  safeFetch,
} from "./base-adapter.js";

interface BonfireProject {
  ProjectID?: string;
  PrivateProjectID?: string;
  ReferenceID?: string;
  ProjectName?: string;
  DateClose?: string;
  DepartmentID?: string;
}

interface BonfireDepartment {
  DepartmentName?: string;
}

abstract class BonfireAdapter implements TenderSourceAdapter {
  abstract adapterType: string;
  protected abstract portalOrigin: string;
  protected abstract organization: string;
  protected abstract country: string;

  async fetchOpportunities(): Promise<TenderOpportunity[]> {
    // Bonfire requires a portal visit to seed the public session cookie on
    // some installations, but its open-opportunity endpoint is public JSON.
    const portalUrl = `${this.portalOrigin}/portal/?tab=openOpportunities`;
    const seed = await safeFetch(portalUrl, {
      headers: { Accept: "text/html" },
    });
    if (!seed.ok)
      throw new Error(`${this.adapterType} portal returned ${seed.status}`);

    const setCookie = seed.headers.get("set-cookie");
    const response = await safeFetch(
      `${this.portalOrigin}/PublicPortal/getOpenPublicOpportunitiesSectionData`,
      {
        headers: {
          Accept: "application/json",
          ...(setCookie ? { Cookie: setCookie } : {}),
        },
      },
    );
    if (!response.ok)
      throw new Error(`${this.adapterType} feed returned ${response.status}`);

    const data = (await response.json()) as {
      success?: number;
      payload?: {
        projects?: Record<string, BonfireProject> | BonfireProject[];
        departments?: Record<string, BonfireDepartment>;
      };
    };
    if (data.success !== 1 || !data.payload?.projects) {
      throw new Error(`${this.adapterType} feed returned an invalid payload`);
    }

    const projects = Array.isArray(data.payload.projects)
      ? data.payload.projects
      : Object.values(data.payload.projects);
    const departments = data.payload.departments ?? {};

    return projects.flatMap((project): TenderOpportunity[] => {
      const title = String(project.ProjectName ?? "").trim();
      if (!title) return [];
      const reference = String(project.ReferenceID ?? "").trim();
      const department =
        departments[String(project.DepartmentID ?? "")]?.DepartmentName ??
        this.organization;
      const deadline = project.DateClose
        ? new Date(`${project.DateClose}Z`)
        : undefined;
      const detailUrl = project.PrivateProjectID
        ? `${this.portalOrigin}/opportunities/private/${project.PrivateProjectID}`
        : `${this.portalOrigin}/opportunities/${project.ProjectID}`;
      // The public list feed contains metadata, not scope. Keep the description
      // title-only so completeness/eligibility cannot mistake boilerplate for
      // a full brief. Reference and closing data remain available in rawData.
      const description = title;

      return [
        {
          externalId: `${this.adapterType}-${project.ProjectID ?? project.PrivateProjectID ?? reference}`,
          title,
          organization: department,
          url: detailUrl,
          deadline:
            deadline && !isNaN(deadline.getTime()) ? deadline : undefined,
          description,
          country: this.country,
          sector: "Government Procurement",
          rawData: project as Record<string, unknown>,
        },
      ];
    });
  }
}

export class BarbadosBonfireAdapter extends BonfireAdapter {
  adapterType = "barbados_bonfire";
  protected portalOrigin = "https://gov-bb.bonfirehub.com";
  protected organization = "Government of Barbados";
  protected country = "Barbados";
}

export class BahamasBonfireAdapter extends BonfireAdapter {
  adapterType = "bahamas_bonfire";
  protected portalOrigin = "https://bahamas.bonfirehub.com";
  protected organization = "Government of The Bahamas";
  protected country = "Bahamas";
}
