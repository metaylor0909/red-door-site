// The public form, its report page and its PDF. Uses nothing from the Hub,
// so it can also be run against older code to compare behavior.
import { beforeEach, expect, test } from 'vitest';
import { POST } from '../src/pages/api/rental-analysis/submit';
import { GET as getPdf } from '../src/pages/rental-analysis/[token]/pdf';
import { ageLastVisit, call, contacts, fakeBrowser, publicFormRequest, renderReport, setup } from './support/harness';

let t: ReturnType<typeof setup>;
beforeEach(() => void (t = setup()));

const submit = async () => (await (await call(POST, publicFormRequest())).json()) as { token: string };

test('a submission saves the owner and emails the owner and LeadSimple', async () => {
  const response = await call(POST, publicFormRequest());
  expect(response.status).toBe(201);
  const body = (await response.json()) as any;
  expect(body.redirectUrl).toBe('/rental-analysis/thank-you');
  const row = t.sqlite.prepare('SELECT * FROM rental_analyses').get() as any;
  expect(row).toMatchObject({
    token: body.token, owner_first_name: 'Pat', owner_email: 'pat@example.com', requested_by: 'owner', contact_consent: 1,
  });
  expect(JSON.parse(row.snapshot_json)).toMatchObject({ estimatedRent: 1400 });
  expect(contacts(t.net)).toHaveLength(2);
});

test('it still needs Turnstile and every required field', async () => {
  expect((await call(POST, publicFormRequest({ 'cf-turnstile-response': '' }))).status).toBe(400);
  const response = await call(POST, publicFormRequest({ owner_email: '', property_beds: '' }));
  expect(response.status).toBe(422);
  expect(Object.keys(((await response.json()) as any).fieldErrors).sort()).toEqual(['owner_email', 'property_beds']);
  expect(t.net.calls.some((c) => c.url.includes('market-tool'))).toBe(false);
});

test("an owner's second visit still alerts Chris; the first and a print view don't", async () => {
  const { token } = await submit();
  t.net.calls.length = 0;
  await renderReport(token);
  ageLastVisit(t.sqlite);
  await renderReport(token, '?print=1');
  expect(contacts(t.net)).toHaveLength(0);
  await renderReport(token);
  expect(contacts(t.net).map((c) => new URL(c.url).hostname).sort()).toEqual(['api.resend.com', 'hooks.zapier.com']);
});

test('the public report and PDF still name Chris and link the online report', async () => {
  const { token } = await submit();
  expect((await renderReport(token)).html).toContain('calendly.com/cknight-19');
  const print = (await renderReport(token, '?print=1')).html;
  expect(print).toContain('<strong>Chris Knight</strong>, Business Development Manager');
  expect(print).toContain(`View this report online: https://www.reddoorrents.com/rental-analysis/${token}`);
});

test('the public PDF opens the print layout, is cached, and expires', async () => {
  const renders = fakeBrowser();
  const { token } = await submit();
  const request = () => new Request(`https://www.reddoorrents.com/rental-analysis/${token}/pdf`);
  const response = await call(getPdf, request(), { token });
  expect(response.status).toBe(200);
  expect(Object.fromEntries(response.headers)).toMatchObject({
    'content-type': 'application/pdf', 'cache-control': 'private, max-age=86400', 'x-robots-tag': 'noindex, nofollow',
    'content-disposition': 'attachment; filename="Rental Analysis - 123 Example St.pdf"',
  });
  expect(renders).toMatchSnapshot([{ url: expect.stringMatching(/\/rental-analysis\/[0-9a-f-]{36}\?print=1$/) }]);
  await call(getPdf, request(), { token });
  expect(renders).toHaveLength(1);
  t.sqlite.exec("UPDATE rental_analyses SET created_at = '2020-01-01T00:00:00.000Z'");
  expect((await call(getPdf, request(), { token })).headers.get('location')).toBe('/rental-analysis/expired');
});
