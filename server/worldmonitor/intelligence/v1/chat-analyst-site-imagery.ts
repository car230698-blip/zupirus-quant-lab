// Orbital satellite imagery removed in Finance + Geopolitics edition.
export const MAX_IMAGERY_COUNTRIES = 0;
export const MAX_IMAGERY_SITES = 0;

export function imageryCountries(): string[] {
  return [];
}

export async function buildWatchedSiteImagery(
  _iso2?: string | null,
  _userQuery?: string,
  _instrumentTerms?: readonly string[],
): Promise<{ section: string; sources: string[]; degraded: boolean }> {
  return { section: '', sources: [], degraded: false };
}
