// The /agent-referrals form's endpoint: both tabs, with a fake internet.
import { beforeEach, expect, test } from 'vitest';
import { POST } from '../src/pages/api/agent-referrals/submit';
import { LEADSIMPLE_AGENT_REFERRAL_ADDRESS } from '../src/lib/agent-referral/emails';
import { AGENT_CONSENT_TEXT, OWNER_PERMISSION_TEXT } from '../src/lib/agent-referral/validation';
import { call, contacts, setup } from './support/harness';

let t: ReturnType<typeof setup>;
beforeEach(() => void (t = setup()));

const AGENT = {
  'cf-turnstile-response': 'token', agent_first_name: 'Avery', agent_last_name: 'Agent', agent_brokerage: 'Test Realty',
  agent_email: 'agent@example.com', agent_phone: '317-555-0101', agent_consent: 'on', property_street: '123 Example St',
  property_city_input: 'Indianapolis', property_zip_input: '46204', utm_source: 'facebook', utm_campaign: 'facebook-realtor-pilot',
};
const OWNER = {
  owner_first_name: 'Oakley', owner_last_name: 'Owner', owner_email: 'owner@example.com', owner_phone: '317-555-0199',
  owner_permission: 'on', notes: 'Oakley Owner is moving in March',
};
const ANALYSIS = {
  ...AGENT, analysis_only: 'true', property_type: 'single-family', property_beds: '3', property_baths: '2', property_sqft: '1400',
};
const REFERRAL = { ...AGENT, ...OWNER, analysis_only: 'false' };

const submit = (fields: Record<string, string>) =>
  call(POST, new Request('https://www.reddoorrents.com/api/agent-referrals/submit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields),
  }));
const emails = () => contacts(t.net).map((c) => JSON.parse(c.body));
const emailTo = (to: string) => emails().find((e) => [e.to].flat().includes(to));
const rows = (table: string) => t.sqlite.prepare(`SELECT * FROM ${table}`).all() as any[];

test('an analysis goes to the agent, Chris and LeadSimple, with the agent as the contact', async () => {
  const response = await submit(ANALYSIS);
  expect(response.status).toBe(201);
  const { redirectUrl } = (await response.json()) as any;
  const [report] = rows('rental_analyses');
  expect(redirectUrl).toBe(`/agent-referrals/thank-you?type=analysis&report=${report.token}`);
  expect(report).toMatchObject({ requested_by: 'agent', owner_email: 'agent@example.com' });
  expect(rows('agent_referrals')[0]).toMatchObject({
    analysis_only: 1, rental_analysis_token: report.token, owner_permission: 0, agent_consent_text: AGENT_CONSENT_TEXT,
    utm_source: 'facebook', utm_campaign: 'facebook-realtor-pilot',
  });
  expect(emails()).toHaveLength(3);
  expect(emailTo('agent@example.com').html).toContain(report.token);
  expect(emailTo('cknight@rdpmindy.com').subject).toContain('New Agent Analysis Request');
  const lead = emailTo(LEADSIMPLE_AGENT_REFERRAL_ADDRESS!).text;
  expect(lead).toContain('Name: Avery Agent\nEmail: agent@example.com\n');
  expect(lead).toContain('Comments: Submission type: Agent analysis only. Do not contact the owner.');
  expect(lead).toContain('Campaign: facebook-realtor-pilot.');
});

test('owner details sent with an analysis are never stored or emailed', async () => {
  // Even an invalid owner email mustn't matter here.
  const response = await submit({ ...ANALYSIS, ...OWNER, owner_email: 'not-an-email' });
  expect(response.status).toBe(201);
  expect(rows('agent_referrals')[0]).toMatchObject({
    owner_first_name: null, owner_last_name: null, owner_email: null, owner_phone: null, owner_permission: 0,
    owner_permission_text: null, notes: null,
  });
  const everything = JSON.stringify([rows('agent_referrals'), rows('rental_analyses'), t.net.calls]);
  for (const trace of ['Oakley', 'not-an-email', '555-0199', 'March']) expect(everything).not.toContain(trace);
});

test('a referral keeps the consent record and makes the owner the contact', async () => {
  const response = await submit(REFERRAL);
  expect(response.status).toBe(201);
  expect(((await response.json()) as any).redirectUrl).toBe('/agent-referrals/thank-you?type=referral');
  expect(rows('rental_analyses')).toHaveLength(0);
  expect(rows('agent_referrals')[0]).toMatchObject({
    analysis_only: 0, owner_email: 'owner@example.com', owner_permission: 1, owner_permission_text: OWNER_PERMISSION_TEXT,
  });
  expect(emails()).toHaveLength(3);
  // The owner hears from a person, never from this form.
  expect(emailTo('owner@example.com')).toBeUndefined();
  const lead = emailTo(LEADSIMPLE_AGENT_REFERRAL_ADDRESS!).text;
  expect(lead).toContain('Name: Oakley Owner\nEmail: owner@example.com\n');
  expect(lead).toContain('Submission type: Owner referral.');
  expect(lead).toContain('No texts until the owner agrees directly.');
  expect(lead).toContain('Referring agent: Avery Agent, Test Realty, agent@example.com, 317-555-0101.');
});

test('a referral needs the owner, their contact details and permission', async () => {
  const response = await submit({ ...AGENT, analysis_only: 'false' });
  expect(response.status).toBe(422);
  expect(Object.keys(((await response.json()) as any).fieldErrors).sort()).toEqual([
    'owner_email', 'owner_first_name', 'owner_last_name', 'owner_permission',
  ]);
  expect(contacts(t.net)).toHaveLength(0);
});

test('the same agent can request several properties, each its own report and lead', async () => {
  await submit(ANALYSIS);
  await submit({ ...ANALYSIS, property_street: '456 Another Ave' });
  const reports = rows('rental_analyses');
  expect(new Set(reports.map((r) => r.token)).size).toBe(2);
  expect(rows('agent_referrals').map((r) => r.property_address)).toEqual(['123 Example St', '456 Another Ave']);
  const leads = emails().filter((e) => [e.to].flat().includes(LEADSIMPLE_AGENT_REFERRAL_ADDRESS));
  expect(leads.map((e) => /Address: (.*)/.exec(e.text)![1])).toEqual(['123 Example St', '456 Another Ave']);
  reports.forEach((r, i) => expect(leads[i].text).toContain(r.token));
});

test('no spam-check token means nothing runs, and the page is told why', async () => {
  const response = await submit({ ...ANALYSIS, 'cf-turnstile-response': '' });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'spam_check' });
  expect(t.net.calls).toHaveLength(0);
  expect(rows('agent_referrals')).toHaveLength(0);
});
