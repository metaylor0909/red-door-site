// GET /api/hub/market-report?city=Fishers: the rental figures behind that
// city's market report page, for the Hub's lease renewals. Reads D1 only,
// never RentCast, and doesn't count toward the Hub's daily analysis cap.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { authenticateHubRequest, hubJson } from '../../../lib/hub/auth';
import { findMarketByCity, loadHubMarketFigures } from '../../../lib/market-reports/hub-figures';

export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await authenticateHubRequest(request, env as unknown as Record<string, unknown>);
  if (!auth.ok) return auth.response;

  const market = findMarketByCity(url.searchParams.get('city') ?? '');
  if (!market) return hubJson(404, { error: 'No market report page covers that city.' });

  try {
    return hubJson(200, await loadHubMarketFigures(env.DB, market));
  } catch (err) {
    console.error('[hub/market-report] Could not read the market data:', err);
    return hubJson(500, { error: 'Market figures are temporarily unavailable. Please try again later.' });
  }
};
