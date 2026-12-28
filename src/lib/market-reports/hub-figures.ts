// The market report figures the Hub quotes in lease renewal emails
// (/api/hub/market-report). Reads the same rentcast_city_cache rows and
// weights multi-city markets by listings the same way as snapshot.ts, so
// they agree with the market's own page, with two differences: more figures,
// and a missing one is always null, never 0. Rental figures only.
import { MARKETS, type MarketConfig } from './markets';

interface RentalBlock {
  averageRent?: number | null;
  medianRent?: number | null;
  averageDaysOnMarket?: number | null;
  medianDaysOnMarket?: number | null;
  totalListings?: number | null;
  dataByBedrooms?: Array<{ bedrooms: number; averageRent?: number | null; totalListings?: number | null }>;
}

export interface HubMarketFigures {
  slug: string;
  name: string;
  pageUrl: string;
  dataAsOf: string | null;
  averageRent: number | null;
  medianRent: number | null;
  averageDaysOnMarket: number | null;
  medianDaysOnMarket: number | null;
  activeListings: number | null;
  byBedrooms: Array<{ beds: number; averageRent: number | null; listings: number | null }>;
}

/** The market whose report page covers this city, or null. Exact match
 * only: a city we don't report on never gets a neighbor's figures. */
export function findMarketByCity(city: string): MarketConfig | null {
  const wanted = city.trim().toLowerCase();
  return MARKETS.find((m) => m.serviceAreaChips.some((chip) => chip.toLowerCase() === wanted)) ?? null;
}

type Weighted = { value: number | null | undefined; weight: number | null | undefined };

/** Average weighted by listings, to the nearest whole number. A single
 * city's figure is used as it is, even with no listing count. */
function weightedAverage(entries: Weighted[]): number | null {
  if (entries.length === 1) return entries[0].value == null ? null : Math.round(entries[0].value);
  let sum = 0;
  let total = 0;
  for (const { value, weight } of entries) {
    if (value == null || !weight) continue;
    sum += value * weight;
    total += weight;
  }
  return total > 0 ? Math.round(sum / total) : null;
}

function sum(values: Array<number | null | undefined>): number | null {
  const known = values.filter((v): v is number => v != null);
  return known.length > 0 ? known.reduce((a, b) => a + b, 0) : null;
}

/** Throws if D1 can't be read, so an outage isn't mistaken for "no data". */
export async function loadHubMarketFigures(db: D1Database, market: MarketConfig): Promise<HubMarketFigures> {
  const rows = await Promise.all(
    market.rentCastSlugs.map((slug) =>
      db
        .prepare('SELECT market_data_json FROM rentcast_city_cache WHERE city_key = ?')
        .bind(`${slug}-in`)
        .first<{ market_data_json: string }>()
    )
  );
  const cities = rows
    .filter((row) => row != null)
    .map((row) => JSON.parse(row.market_data_json) as { dataAsOf?: string; rentalData?: RentalBlock });
  const rentals = cities.map((c) => c.rentalData ?? {});
  const average = (field: 'averageRent' | 'medianRent' | 'averageDaysOnMarket' | 'medianDaysOnMarket') =>
    weightedAverage(rentals.map((r) => ({ value: r[field], weight: r.totalListings })));

  const bedrooms = rentals.flatMap((r) => r.dataByBedrooms ?? []);
  const bedCounts = [...new Set(bedrooms.map((b) => b.bedrooms))].sort((a, b) => a - b);

  return {
    slug: market.slug,
    name: market.h1.replace(' Market Report', ''),
    pageUrl: `https://www.reddoorrents.com/${market.slug}-market-reports`,
    dataAsOf: cities.find((c) => c.dataAsOf)?.dataAsOf ?? null,
    averageRent: average('averageRent'),
    medianRent: average('medianRent'),
    averageDaysOnMarket: average('averageDaysOnMarket'),
    medianDaysOnMarket: average('medianDaysOnMarket'),
    activeListings: sum(rentals.map((r) => r.totalListings)),
    byBedrooms: bedCounts.map((beds) => {
      const entries = bedrooms.filter((b) => b.bedrooms === beds);
      return {
        beds,
        averageRent: weightedAverage(entries.map((e) => ({ value: e.averageRent, weight: e.totalListings }))),
        listings: sum(entries.map((e) => e.totalListings)),
      };
    }),
  };
}
