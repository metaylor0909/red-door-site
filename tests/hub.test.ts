import { createHash, createHmac } from 'node:crypto';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { POST } from '../src/pages/api/hub/rental-analysis';
import { GET as getHubPdf } from '../src/pages/api/hub/rental-analysis/[reportId]/pdf';
import { GET as getMarket } from '../src/pages/api/hub/market-report';
import { POST as submitPublicForm } from '../src/pages/api/rental-analysis/submit';
import { MARKETS } from '../src/lib/market-reports/markets';
import { loadMarketReportSnapshot } from '../src/lib/market-reports/snapshot';
import { HUB_SECRET, ageLastVisit, call, contacts, fakeBrowser, publicFormRequest, renderReport, setup } from './support/harness';

const HOME = { street: '123 Example St', city: 'Indianapolis', zip: '46204', beds: 3, baths: 2, sqft: 1400, propertyType: 'single-family' };

// Signs independently of src/lib/hub/auth.ts, as the Hub will.
function signed(method: 'GET' | 'POST', path: string, body = '', o: { secret?: string; age?: number; sentBody?: string; sentPath?: string } = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000) - (o.age ?? 0));
  const hash = createHash('sha256').update(body).digest('hex');
  const signature = createHmac('sha256', o.secret ?? HUB_SECRET).update([timestamp, method, path, hash].join('\n')).digest('hex');
  return new Request(`https://www.reddoorrents.com${o.sentPath ?? path}`, {
    method,
    headers: { 'x-rds-timestamp': timestamp, 'x-rds-signature': signature, 'Content-Type': 'application/json' },
    ...(method === 'POST' && { body: o.sentBody ?? body }),
  });
}
const analysis = (body: unknown = HOME, o = {}) => signed('POST', '/api/hub/rental-analysis', JSON.stringify(body), o);
const run = async () => (await (await call(POST, analysis())).json()) as any;
const pdf = (id: string, o = {}) => call(getHubPdf, signed('GET', `/api/hub/rental-analysis/${id}/pdf`, '', o), { reportId: id });

let t: ReturnType<typeof setup>;
beforeEach(() => void (t = setup()));

describe('signature', () => {
  test('a good signature is accepted', async () => {
    expect((await call(POST, analysis())).status).toBe(200);
  });

  const bad: Array<[string, () => Request]> = [
    ['wrong secret', () => analysis(HOME, { secret: 'x'.repeat(40) })],
    ['301+ seconds old', () => analysis(HOME, { age: 302 })],
    ['301+ seconds ahead', () => analysis(HOME, { age: -302 })],
    ['changed body', () => analysis(HOME, { sentBody: JSON.stringify({ ...HOME, sqft: 1401 }) })],
    ['changed path', () => analysis(HOME, { sentPath: '/api/hub/rental-analysis?x=1' })],
    ['no signature', () => { const r = analysis(); r.headers.delete('x-rds-signature'); return r; }],
    ['no timestamp', () => { const r = analysis(); r.headers.delete('x-rds-timestamp'); return r; }],
    ['badly formed signature', () => { const r = analysis(); r.headers.set('x-rds-signature', 'zz'); return r; }],
    ['badly formed timestamp', () => { const r = analysis(); r.headers.set('x-rds-timestamp', 'now'); return r; }],
  ];
  test.each(bad)('refused: %s', async (_name, request) => {
    expect((await call(POST, request())).status).toBe(401);
    expect(t.net.calls).toHaveLength(0);
  });

  test.each([undefined, '', 'short'])('refused when the site secret is %j', async (secret) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    t.env.HUB_RENTAL_ANALYSIS_SECRET = secret;
    expect((await call(POST, analysis(HOME, { secret: secret || 'x' }))).status).toBe(401);
    expect(t.net.calls).toHaveLength(0);
  });

  test('the PDF and market endpoints use the same check', async () => {
    expect((await pdf(crypto.randomUUID(), { secret: 'x'.repeat(40) })).status).toBe(401);
    expect((await call(getMarket, signed('GET', '/api/hub/market-report?city=Fishers', '', { sentPath: '/api/hub/market-report?city=Avon' }))).status).toBe(401);
  });
});

describe('rental analysis', () => {
  test('answers in the agreed shape, uncached', async () => {
    const response = await call(POST, analysis());
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = (await response.json()) as any;
    expect(Object.keys(body)).toEqual(['estimatedRent', 'rangeLow', 'rangeHigh', 'confidence', 'comps', 'ranAt', 'reportId']);
    expect(body.estimatedRent).toBe(1400);
    expect(body.confidence).toEqual({ percent: expect.any(Number), label: expect.any(String) });
    expect(Object.keys(body.comps[0])).toEqual(['address', 'rent', 'beds', 'baths', 'sqft', 'status', 'date', 'source']);
    expect(body.comps[0]).toMatchObject({ status: 'rented', source: 'rentengine' });
  });

  test("gives the public form's figures for the same home", async () => {
    await call(submitPublicForm, publicFormRequest());
    const hub = await run();
    const [a, b] = t.sqlite.prepare('SELECT snapshot_json FROM rental_analyses').all() as any[];
    expect(a.snapshot_json).toBe(b.snapshot_json);
    expect(JSON.parse(a.snapshot_json).estimatedRent).toBe(hub.estimatedRent);
  });

  test('sends no email or webhook, saves no person, and logs no address', async () => {
    const logs = (['log', 'warn', 'error', 'info'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { reportId } = await run();
    expect(contacts(t.net)).toHaveLength(0);
    expect(t.sqlite.prepare('SELECT * FROM rental_analyses').get()).toMatchObject({
      token: reportId, requested_by: 'hub', owner_email: '', owner_first_name: null, owner_last_name: null, owner_phone: null,
      preferred_contact_method: null, contact_consent: null, contact_consent_text: null, agent_referral_id: null, current_rent: null,
    });
    expect(JSON.stringify(logs.flatMap((l) => l.mock.calls.map((c) => c.map(String))))).not.toContain('Example St');
  });

  test('opening its page, however often, never alerts Chris or counts a visit', async () => {
    const { reportId } = await run();
    t.net.calls.length = 0;
    for (let i = 0; i < 4; i++) {
      expect((await renderReport(reportId)).status).toBe(200);
      ageLastVisit(t.sqlite);
    }
    expect(contacts(t.net)).toHaveLength(0);
    expect(t.sqlite.prepare('SELECT distinct_visit_count n, last_view_at v FROM rental_analyses').get()).toEqual({ n: 0, v: null });
  });

  test('no comparables means null, never a guess', async () => {
    t.net.comps = [];
    expect(await run()).toMatchObject({ estimatedRent: null, rangeLow: null, rangeHigh: null, comps: [], reportId: expect.any(String) });
  });

  test.each([
    [{ ...HOME, beds: '3' }, 'beds'], [{ ...HOME, zip: 46204 }, 'zip'], [{ ...HOME, propertyType: 'castle' }, 'propertyType'],
    [{ ...HOME, sqft: undefined }, 'sqft'], [{ ...HOME, ownerName: 'Pat' }, 'ownerName'], [[HOME], 'body'],
  ])('422 names the field (%#)', async (body, field) => {
    const response = await call(POST, analysis(body));
    expect(response.status).toBe(422);
    expect(Object.keys(((await response.json()) as any).fieldErrors)).toEqual([field]);
    expect(t.net.calls).toHaveLength(0);
  });

  test('stops at 15 a day; an address that is not found is not counted', async () => {
    t.net.addressFound = false;
    const missing = await call(POST, analysis());
    expect(missing.status).toBe(422);
    expect(await missing.json()).toEqual({ error: 'Could not locate that address.', fieldErrors: { street: expect.any(String) } });
    t.net.addressFound = true;
    const statuses = await Promise.all(Array.from({ length: 17 }, async () => (await call(POST, analysis())).status));
    expect(statuses.filter((s) => s === 200)).toHaveLength(15);
    expect(statuses.filter((s) => s === 429)).toHaveLength(2);
    expect(t.net.calls.filter((c) => c.url.includes('market-tool'))).toHaveLength(15);
    expect((await call(submitPublicForm, publicFormRequest())).status).toBe(201);
  });
});

describe('PDF', () => {
  test('a Hub report comes back as an uncached PDF', async () => {
    fakeBrowser();
    const { reportId } = await run();
    for (let i = 0; i < 2; i++) {
      const response = await pdf(reportId);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/pdf');
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });

  test("refused for a public report's token, an unknown one and a malformed one", async () => {
    const renders = fakeBrowser();
    const { token } = (await (await call(submitPublicForm, publicFormRequest())).json()) as any;
    for (const id of [token, crypto.randomUUID(), 'nope']) expect((await pdf(id)).status).toBe(404);
    expect(renders).toHaveLength(0);
  });

  test.each([['with comps', true], ['with none', false]])('has no Chris, scheduling link or online link (%s)', async (_n, comps) => {
    if (!comps) t.net.comps = [];
    const { reportId } = await run();
    for (const query of ['?print=1', '']) {
      const main = (await renderReport(reportId, query)).html.match(/<main[\s\S]*<\/main>/)![0];
      expect(main).not.toMatch(/Chris|Knight|calendly|View this report online|Managing This Property/i);
    }
    const print = (await renderReport(reportId, '?print=1')).html;
    expect(print).toContain('Reply to the email it came with, or call Red Door Property Management at 317-660-1626.');
    expect(print).toContain('It is not an appraisal');
  });
});

test('Hub reports leave out the selling nudge and the fixed city text; public ones keep them', async () => {
  const block = { averageRent: 2197, medianRent: 2151, averageDaysOnMarket: 56, totalListings: 142, dataByBedrooms: [{ bedrooms: 3, averageRent: 2274, totalListings: 90 }] };
  t.sqlite.prepare('INSERT INTO rentcast_city_cache VALUES (?, ?, ?)').run('fishers-in', JSON.stringify({
    dataAsOf: '2026-12-01', rentalData: block, saleData: { averagePrice: 459283, medianPrice: 384298, totalListings: 463 },
  }), '');
  const { reportId } = await run();
  const { token } = (await (await call(submitPublicForm, publicFormRequest())).json()) as any;
  t.sqlite.exec("UPDATE rental_analyses SET property_city = 'Fishers'");
  const hub = (await renderReport(reportId, '?print=1')).html;
  const open = (await renderReport(token, '?print=1')).html;
  for (const text of ['Weighing selling', 'Typical size runs around']) {
    expect(open).toContain(text);
    expect(hub).not.toContain(text);
  }
  expect(hub).toContain('$459,283');
});

describe('market report', () => {
  const seed = (slug: string, rentalData: unknown) =>
    t.sqlite.prepare('INSERT INTO rentcast_city_cache VALUES (?, ?, ?)')
      .run(`${slug}-in`, JSON.stringify({ dataAsOf: '2026-12-01', rentalData, saleData: { averagePrice: 999999, totalListings: 9999 } }), '');
  const get = async (city: string) => {
    const response = await call(getMarket, signed('GET', `/api/hub/market-report?city=${encodeURIComponent(city)}`));
    return { status: response.status, body: (await response.json()) as any };
  };
  const block = (rent: number, listings: number, days = 40) => ({
    averageRent: rent, medianRent: rent - 50, averageDaysOnMarket: days, medianDaysOnMarket: days / 2, totalListings: listings,
    dataByBedrooms: [{ bedrooms: 3, averageRent: rent, totalListings: listings }],
  });

  test('one city', async () => {
    seed('fishers', block(2100, 85));
    expect((await get(' fishers ')).body).toEqual({
      slug: 'fishers', name: 'Fishers', pageUrl: 'https://www.reddoorrents.com/fishers-market-reports', dataAsOf: '2026-12-01',
      averageRent: 2100, medianRent: 2050, averageDaysOnMarket: 40, medianDaysOnMarket: 20, activeListings: 85,
      byBedrooms: [{ beds: 3, averageRent: 2100, listings: 85 }],
    });
    expect(t.net.calls).toHaveLength(0);
    expect(t.sqlite.prepare('SELECT count(*) n FROM hub_analysis_daily_calls').get()).toEqual({ n: 0 });
  });

  test('Avon, Brownsburg and Plainfield are Westside, weighted by listings, as the page shows', async () => {
    seed('avon', block(2000, 10)); seed('brownsburg', block(1000, 30)); seed('plainfield', block(1500, 0));
    const page = await loadMarketReportSnapshot(t.env.DB as any, ['avon', 'brownsburg', 'plainfield']);
    for (const city of ['Avon', 'Brownsburg', 'Plainfield']) {
      expect((await get(city)).body).toMatchObject({
        slug: 'westside', averageRent: 1250, medianRent: page!.medianRent, activeListings: page!.activeListings,
        byBedrooms: [{ beds: 3, averageRent: 1250, listings: 40 }],
      });
    }
  });

  test('a missing figure is null, never 0, and does not drag an average down', async () => {
    seed('fishers', { averageRent: 2100 });
    expect((await get('Fishers')).body).toMatchObject({ averageRent: 2100, medianRent: null, activeListings: null, byBedrooms: [] });
    seed('avon', { ...block(2000, 10), medianRent: null }); seed('brownsburg', block(1000, 10));
    expect((await get('Avon')).body.medianRent).toBe(950);
    expect((await get('Lebanon')).body).toMatchObject({ dataAsOf: null, averageRent: null });
  });

  test('a city with no page is a 404', async () => {
    for (const city of ['Carmel', 'Zionsville', 'Westside Heights', '']) expect((await get(city)).status).toBe(404);
  });

  test('every market is found by each city it covers', async () => {
    for (const m of MARKETS) for (const city of m.serviceAreaChips) expect((await get(city)).body.slug).toBe(m.slug);
  });
});
