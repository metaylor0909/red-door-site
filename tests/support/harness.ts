// Shared test setup: an in-memory D1 built from the real migrations, and a
// fake internet that records every outgoing request. Nothing here can reach
// a real service.
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { vi } from 'vitest';
import { env } from './cloudflare-workers';

const MIGRATIONS = new URL('../../db/migrations/', import.meta.url);

export function createDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).sort()) sqlite.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  const d1 = {
    prepare(sql: string) {
      let args: any[] = [];
      const statement = {
        bind: (...values: any[]) => ((args = values), statement),
        first: async () => sqlite.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
        run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
      };
      return statement;
    },
  };
  return { sqlite, d1 };
}

export const COMP = {
  unit_number: null, beds: 3, baths: 2, sqft: 1400, days_on_market: 20, status: 'rented',
  latitude: 39.77, longitude: -86.15, property_type: 'Single Family', zipcode: '46204', furnished: false,
  in_apartment_complex: false, num_parking_spots: null,
};

export function compsAt(rents: number[]) {
  const date = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  return rents.map((rent, i) => ({ ...COMP, address: `${100 + i} Comp St`, rent, date_rented: date }));
}

export interface Internet {
  calls: Array<{ url: string; body: string }>;
  comps: unknown[];
  addressFound: boolean;
}

export function fakeInternet(): Internet {
  const net: Internet = { calls: [], comps: compsAt([1300, 1350, 1400, 1450, 1500]), addressFound: true };
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    net.calls.push({ url, body: String(init?.body ?? '') });
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    if (url.includes('api.mapbox.com/geocoding')) {
      return json({
        features: net.addressFound
          ? [{ center: [-86.15, 39.77], relevance: 1, context: [
              { id: 'place.1', text: 'Indianapolis' }, { id: 'region.1', text: 'Indiana', short_code: 'US-IN' }, { id: 'postcode.1', text: '46204' },
            ] }]
          : [],
      });
    }
    if (url.includes('/market-tool/comps')) return json(net.comps);
    if (url.includes('turnstile')) return json({ success: true });
    if (url.includes('api.resend.com') || url.includes('hooks.zapier.com')) return json({ id: 'fake' });
    return new Response('unexpected', { status: 500 });
  });
  return net;
}

/** Calls that would reach a person: email or the LeadSimple webhook. */
export const contacts = (net: Internet) => net.calls.filter((c) => /resend\.com|zapier\.com/.test(c.url));

export const HUB_SECRET = 'test-only-hub-secret-0123456789-abcdef';

export function setup() {
  const { sqlite, d1 } = createDb();
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, {
    DB: d1,
    MAPBOX_TOKEN: 'fake', RENTENGINE_RENTAL_ANALYSIS_KEY: 'fake', RESEND_API_KEY: 'fake', TURNSTILE_SECRET_KEY: 'fake',
    ZAPIER_BD_ALERT_WEBHOOK_URL: 'https://hooks.zapier.com/hooks/catch/fake',
    HUB_RENTAL_ANALYSIS_SECRET: HUB_SECRET,
  });
  return { sqlite, net: fakeInternet(), env };
}

/** Calls an endpoint the way Astro does. */
export async function call(handler: any, request: Request, params: Record<string, string> = {}): Promise<Response> {
  return handler({
    request, params, url: new URL(request.url),
    redirect: (location: string, status = 302) => new Response(null, { status, headers: { location } }),
  });
}

const PUBLIC_FORM = {
  'cf-turnstile-response': 'token', owner_first_name: 'Pat', owner_last_name: 'Example', owner_email: 'pat@example.com',
  owner_phone: '317-555-0100', preferred_contact_method: 'email', contact_consent: 'on', property_street: '123 Example St',
  property_city_input: 'Indianapolis', property_zip_input: '46204', property_beds: '3', property_baths: '2', property_sqft: '1400',
  property_type: 'single-family', property_status: 'vacant', desired_timeline: 'asap', current_rent: '',
};
export const publicFormRequest = (changes: Record<string, string> = {}) =>
  new Request('https://www.reddoorrents.com/api/rental-analysis/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...PUBLIC_FORM, ...changes }),
  });

export async function renderReport(token: string, query = ''): Promise<{ status: number; html: string }> {
  const { experimental_AstroContainer: Container } = await import('astro/container');
  const { default: Page } = await import('../../src/pages/rental-analysis/[token].astro');
  const container = await Container.create();
  const response = await container.renderToResponse(Page as any, {
    params: { token }, partial: false,
    request: new Request(`https://www.reddoorrents.com/rental-analysis/${token}${query}`),
  });
  return { status: response.status, html: await response.text() };
}

/** Makes the last visit old enough that the next one counts as new. */
export const ageLastVisit = (sqlite: DatabaseSync) =>
  sqlite.prepare('UPDATE rental_analyses SET last_view_at = ? WHERE last_view_at IS NOT NULL')
    .run(new Date(Date.now() - 2 * 3_600_000).toISOString());

/** Stands in for Browser Rendering and the edge cache. */
export function fakeBrowser() {
  const renders: any[] = [];
  env.BROWSER = {
    quickAction: async (_action: string, options: any) => (renders.push(options), new Response('%PDF-fake')),
  };
  const store = new Map<string, Response>();
  vi.stubGlobal('caches', {
    default: {
      match: async (req: Request) => store.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => void store.set(req.url, res),
    },
  });
  return renders;
}
