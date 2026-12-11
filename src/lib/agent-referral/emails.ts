// Agent referral form emails (/agent-referrals): the notification to Chris,
// the LeadSimple lead, and the confirmation to the referring agent. In
// analysis-only mode the agent gets the rental analysis tool's own report
// email instead of the confirmation (see the submit endpoint).
//
// LeadSimple uses its manual email-to-lead format, the same one the rental
// analysis tool sends (src/lib/rental-analysis/emails.ts): subject "New
// Lead", fixed labeled lines, everything else in Comments. LeadSimple sets
// the lead source from the inbound address alone, so referrals need their
// own address, from a "Realtor Referral" source created in LeadSimple
// (Settings > Sources > Add Source). Chris set that source up on Dec 11
// (its address is under Settings > Sources > Realtor Referral > Next >
// Configure Auto-Import). If the address below is ever set to null, no
// LeadSimple email is sent, and the notification to Chris says so, so he
// can add the lead by hand.

import type { AgentReferral } from './validation';

const SENDER = '"Red Door Property Management" <reports@mail.rdpmindy.com>';
const STAFF_RECIPIENT = 'cknight@rdpmindy.com';
const CHRIS_REPLY_TO = 'cknight@rdpmindy.com';

/** The inbound address of LeadSimple's "Realtor Referral" source. */
export const LEADSIMPLE_AGENT_REFERRAL_ADDRESS: string | null = 'new-dealf8365a10c7@newlead.leadsimple.com';

const RED_DOOR_ADDRESS = '3815 River Crossing Parkway, Suite 100, Indianapolis, Indiana 46240';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fullName(first: string | null, last: string | null): string {
  return [first, last].filter(Boolean).join(' ');
}

function propertyLine(r: AgentReferral): string {
  return `${r.propertyStreet}, ${r.propertyCityInput}, IN ${r.propertyZipInput}`;
}

export interface AnalysisSummary {
  reportUrl: string;
  estimatedRent: number | null;
  rangeLow: number | null;
  rangeHigh: number | null;
  confidencePercent: number;
}

function estimateText(a: AnalysisSummary): string {
  return a.estimatedRent != null
    ? `$${a.estimatedRent.toLocaleString()}/mo (range $${a.rangeLow?.toLocaleString()}-$${a.rangeHigh?.toLocaleString()}), ${a.confidencePercent}% confidence`
    : 'No automated estimate: not enough comparable rentals nearby. The agent was told Chris will follow up with a rent range.';
}

function row(label: string, valueHtml: string): string {
  return `<tr><td style="padding:6px 0;color:#717073;width:150px;vertical-align:top;">${label}</td><td style="padding:6px 0;">${valueHtml}</td></tr>`;
}

function shell(kicker: string, heading: string, bodyHtml: string): string {
  return `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f5f5f6;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f6;padding:32px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px 0;">
                <p style="margin:0 0 4px;color:#717073;font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;">${kicker}</p>
                <h1 style="margin:0 0 18px;font-size:22px;">${heading}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 28px;font-size:15px;line-height:1.5;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px;background:#f5f5f6;">
                <p style="margin:0;color:#717073;font-size:12px;">Red Door Property Management &middot; ${RED_DOOR_ADDRESS}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/** The notification to Chris. Reply goes to the agent. */
export function buildStaffNotificationEmail(
  r: AgentReferral,
  analysis: AnalysisSummary | null,
  sentToLeadSimple: boolean,
  /** Analysis-only, but the automatic analysis couldn't run (usually
   * RentEngine's 40-calls-a-day cap or an outage). */
  analysisFailed = false
): { from: string; to: string; subject: string; html: string; replyTo: string } {
  const agentName = fullName(r.agentFirstName, r.agentLastName);
  const ownerName = fullName(r.ownerFirstName, r.ownerLastName);
  const e = escapeHtml;

  const rows = [
    row('Agent', `${e(agentName)}<br />${e(r.agentBrokerage)}`),
    row('Agent email', `<a href="mailto:${e(r.agentEmail)}" style="color:#8b0e04;">${e(r.agentEmail)}</a>`),
    row('Agent phone', e(r.agentPhone)),
    row('Property', e(propertyLine(r))),
  ];
  if (ownerName || r.ownerEmail || r.ownerPhone) {
    rows.push(row('Owner', e(ownerName) || '&mdash;'));
    rows.push(row('Owner email', r.ownerEmail ? `<a href="mailto:${e(r.ownerEmail)}" style="color:#8b0e04;">${e(r.ownerEmail)}</a>` : '&mdash;'));
    rows.push(row('Owner phone', r.ownerPhone ? e(r.ownerPhone) : '&mdash;'));
  }
  if (!r.analysisOnly) {
    rows.push(row('Owner permission', 'Agent confirmed the owner agreed to a call or email. No texts until the owner agrees directly.'));
  }
  if (analysis) {
    rows.push(row('Estimate', e(estimateText(analysis))));
    rows.push(row('Report', `<a href="${e(analysis.reportUrl)}" style="color:#8b0e04;">View the report</a>`));
  }
  if (r.utmSource || r.utmCampaign) {
    rows.push(row('Campaign', e([r.utmSource, r.utmCampaign].filter(Boolean).join(' / '))));
  }

  const intro = analysisFailed
    ? `<p style="margin:0 0 16px;"><strong>Analysis only, and it couldn't run automatically.</strong> Please run it at reddoorrents.com/rental-analysis and email it to the agent, who was told you'd send it. Don't contact the owner.</p>`
    : r.analysisOnly
    ? `<p style="margin:0 0 16px;"><strong>Analysis only.</strong> The agent asked for a rental analysis and does <strong>not</strong> want Red Door to contact the owner yet. The report was emailed to the agent.</p>`
    : `<p style="margin:0 0 16px;">${e(agentName)} referred an owner to Red Door. Reach out to the owner by phone or email, and let the agent know once you've connected.</p>`;
  const leadSimpleNote = sentToLeadSimple
    ? ''
    : `<p style="margin:16px 0 0;padding:12px 14px;background:#fcecea;border-radius:6px;">Not sent to LeadSimple: the Realtor Referral source's inbound address isn't set up on the website yet. Please add this lead by hand.</p>`;

  const html = shell(
    r.analysisOnly ? 'New Agent Analysis Request' : 'New Agent Referral',
    e(r.analysisOnly ? propertyLine(r) : ownerName),
    `${intro}
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;">${rows.join('')}</table>
                <p style="margin:20px 0 6px;color:#717073;font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;">Notes</p>
                <p style="margin:0;white-space:pre-line;">${r.notes ? e(r.notes) : '(none)'}</p>
                ${leadSimpleNote}`
  );

  return {
    from: SENDER,
    to: STAFF_RECIPIENT,
    subject: r.analysisOnly
      ? `New Agent Analysis Request — ${r.propertyStreet} (${agentName})`
      : `New Agent Referral — ${ownerName} from ${agentName}`,
    html,
    replyTo: r.agentEmail,
  };
}

/** The lead in LeadSimple, per Chris's spec (Dec 11): the agent is the
 * primary contact on analysis-only requests, and the owner only when the
 * agent confirmed the owner agreed to be contacted. Comments start with
 * the submission type and consent status; owner referrals also carry the
 * referring agent's details there. Analysis-only requests leave out any
 * owner details the agent added, since that owner hasn't agreed to be
 * contacted (they're still in Chris's notification and in D1). Null when
 * the source address isn't set up yet. */
export function buildLeadSimpleReferralEmail(
  r: AgentReferral,
  analysis: AnalysisSummary | null
): { from: string; to: string; subject: string; text: string } | null {
  if (!LEADSIMPLE_AGENT_REFERRAL_ADDRESS) return null;
  const agentName = fullName(r.agentFirstName, r.agentLastName);
  const ownerIsLead = !r.analysisOnly && r.ownerPermission;
  const lead = ownerIsLead
    ? { name: fullName(r.ownerFirstName, r.ownerLastName), email: r.ownerEmail ?? '', phone: r.ownerPhone ?? '' }
    : { name: agentName, email: r.agentEmail, phone: r.agentPhone };
  const comments = [
    r.analysisOnly
      ? 'Submission type: Agent analysis only. Do not contact the owner.'
      : 'Submission type: Owner referral.',
    ownerIsLead
      ? 'Owner consent: agent confirmed the owner agreed to a call or email. No texts until the owner agrees directly.'
      : 'Owner consent: none. The owner has not agreed to be contacted.',
    'Agent consent: agreed to be contacted by phone, email or text.',
    ownerIsLead
      ? `Referring agent: ${agentName}, ${r.agentBrokerage}, ${r.agentEmail}, ${r.agentPhone}.`
      : `Brokerage: ${r.agentBrokerage}.`,
    analysis ? `Estimated rent: ${estimateText(analysis)}. Full report: ${analysis.reportUrl}` : '',
    r.notes ? `Notes: ${r.notes}` : '',
    r.utmCampaign ? `Campaign: ${r.utmCampaign}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  // Single-line values: a stray newline would start a new labeled line in
  // LeadSimple's parser.
  const flat = (value: string) => value.replace(/\s+/g, ' ').trim();
  const text = `Name: ${flat(lead.name)}
Email: ${flat(lead.email)}
Phone Number: ${flat(lead.phone)}
Address: ${flat(r.propertyStreet)}
City: ${flat(r.propertyCityInput)}
State: IN
Zip Code: ${flat(r.propertyZipInput)}
Comments: ${flat(comments)}`;

  return { from: SENDER, to: LEADSIMPLE_AGENT_REFERRAL_ADDRESS, subject: 'New Lead', text };
}

/** The confirmation to the agent after a referral, or after an
 * analysis-only request whose analysis couldn't run automatically
 * (`analysisPending`). A successful analysis-only request gets the
 * report email instead. */
export function buildAgentConfirmationEmail(r: AgentReferral, analysisPending = false): {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo: string;
} {
  const e = escapeHtml;
  const ownerName = fullName(r.ownerFirstName, r.ownerLastName);
  const paragraphs = [
    analysisPending
      ? `Thanks for your request for ${r.propertyStreet}. We couldn't run the rental analysis automatically just now, so Chris Knight will prepare it and email it to you. We won't contact the owner.`
      : `Thanks for referring ${ownerName} and ${r.propertyStreet} to Red Door. Chris Knight will reach out to them by phone or email shortly.`,
    'Your client stays your client. We manage the rental, and when they’re ready to sell or buy, we send them back to you.',
    'Questions in the meantime? Reply to this email or call us at 317.660.1626.',
  ];
  const html = shell(
    'Referral Received',
    `Thanks, ${e(r.agentFirstName)}`,
    paragraphs.map((p) => `<p style="margin:0 0 14px;">${e(p)}</p>`).join('\n                ') +
      `\n                <p style="margin:0;">Chris Knight<br />Red Door Property Management</p>`
  );
  return {
    from: '"Chris Knight, Red Door Property Management" <reports@mail.rdpmindy.com>',
    to: r.agentEmail,
    subject: analysisPending
      ? `Your rental analysis request: ${r.propertyStreet}`
      : `Thanks for the referral: ${r.propertyStreet}`,
    html,
    text: `Hi ${r.agentFirstName},\n\n${paragraphs.join('\n\n')}\n\nChris Knight\nRed Door Property Management`,
    replyTo: CHRIS_REPLY_TO,
  };
}
