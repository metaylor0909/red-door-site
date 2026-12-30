// Ad and campaign tags on the lead forms (src/lib/campaign.ts).
import { beforeEach, expect, test } from 'vitest';
import { POST } from '../src/pages/api/rental-analysis/submit';
import { POST as contactPost } from '../src/pages/api/contact/submit';
import { isChatGptAd, readCampaign } from '../src/lib/campaign';
import { call, contacts, publicFormRequest, setup } from './support/harness';

const AD = { utm_source: 'chatgpt', utm_medium: 'cpc', utm_campaign: 'owner-rental-analysis', utm_content: 'rent-estimate' };

let t: ReturnType<typeof setup>;
beforeEach(() => void (t = setup()));

const leadEmail = () => contacts(t.net).map((c) => JSON.parse(c.body)).find((m) => m.subject === 'New Lead');

test('a ChatGPT ad lead goes to its own LeadSimple source and names the ad', async () => {
  expect((await call(POST, publicFormRequest(AD))).status).toBe(201);
  expect(leadEmail().to).toBe('new-deal8d1abf355f@newlead.leadsimple.com');
  expect(leadEmail().text).toContain('Came from: ChatGPT ad, campaign owner-rental-analysis, ad rent-estimate. Full report:');
});

test('an untagged lead is unchanged', async () => {
  await call(POST, publicFormRequest());
  expect(leadEmail().to).toBe('new-deal937b93ae52@newlead.leadsimple.com');
  expect(leadEmail().text).not.toContain('Came from');
});

test("tags can't add fields to the LeadSimple email", async () => {
  await call(POST, publicFormRequest({ ...AD, utm_content: 'x\nEmail: other@example.com' }));
  expect(leadEmail().text.match(/^Email:/gm)).toHaveLength(1);
});

test('unpaid ChatGPT links are not counted as ads', () => {
  expect(isChatGptAd(readCampaign(AD))).toBe(true);
  expect(isChatGptAd(readCampaign({ utm_source: 'chatgpt.com' }))).toBe(false);
  expect(readCampaign({})).toBeNull();
});

test('the contact form notification names the ad', async () => {
  const request = new Request('https://www.reddoorrents.com/api/contact/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      'cf-turnstile-response': 'token', name: 'Pat Example', email: 'pat@example.com', inquiry_type: 'Other', referral_source: 'Other', ...AD,
    }),
  });
  expect((await call(contactPost, request)).status).toBe(201);
  expect(contacts(t.net)[0].body).toContain('ChatGPT ad, campaign owner-rental-analysis, ad rent-estimate');
});
