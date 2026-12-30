import { describeCampaign, isChatGptAd, type Campaign } from '../campaign';

// Decision #8 step 12's two emails. Sender identity, the LeadSimple
// inbound address, the Calendly link, and Red Door's real business
// address are all FINAL/confirmed values written directly into
// claude/rental-analysis-tool-build.md (decisions #5, #6, #8) — treated
// as fixed constants here, not secrets, same as the Zapier webhook is
// documented in the build brief itself.

// Sending domain revised 2026-09-20 from mail.reddoorrents.com to
// mail.rdpmindy.com — see claude/rental-analysis-tool-build.md, decision
// #8's "Resend sending domain/address" note for why.
const SENDER = '"Chris Knight, Red Door Property Management" <reports@mail.rdpmindy.com>';
const REPLY_TO = 'cknight@rdpmindy.com';
const LEADSIMPLE_INBOUND_ADDRESS = 'new-deal937b93ae52@newlead.leadsimple.com';
/** The inbound address of LeadSimple's "ChatGPT Ads" source. LeadSimple sets
 * the lead source from the receiving address alone, so ad leads only show
 * that source once this is filled in (LeadSimple: Settings > Sources > Add
 * Source > Configure Auto-Import). While it's null they go to the usual
 * address, and the ad is still named in Comments. */
export const LEADSIMPLE_CHATGPT_ADS_ADDRESS: string | null = null;
const CALENDLY_URL = 'https://calendly.com/cknight-19/phone-call';
const RED_DOOR_ADDRESS = '3815 River Crossing Parkway, Suite 100, Indianapolis, Indiana 46240';

// The street address is exactly what the visitor typed (submit.ts keeps
// intake.propertyStreet), so it must be escaped before it goes into HTML.
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface OwnerEmailParams {
  ownerName: string;
  ownerEmail: string;
  propertyAddress: string;
  /** null when no comps were found — the email swaps the figure for a
   * "we'll follow up personally" note instead of printing $NaN. */
  estimatedRent: number | null;
  rangeLow: number | null;
  rangeHigh: number | null;
  confidencePercent: number;
  confidenceBucketLabel: string;
  reportUrl: string;
}

export function buildOwnerEmail(raw: OwnerEmailParams): { from: string; to: string; subject: string; html: string; replyTo: string } {
  const params = {
    ...raw,
    propertyAddress: escapeHtml(raw.propertyAddress),
    confidenceBucketLabel: escapeHtml(raw.confidenceBucketLabel),
    reportUrl: escapeHtml(raw.reportUrl),
  };
  // Headline-only per decision #5 — estimate, range, confidence, one
  // CTA, no charts/tables. Inline styles and a system font stack, since
  // self-hosted web fonts don't render reliably across email clients.
  const estimateBlock =
    params.estimatedRent != null && params.rangeLow != null && params.rangeHigh != null
      ? `<p style="margin:0 0 6px;color:#717073;font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;">Estimated Monthly Rent</p>
                <p style="margin:0 0 6px;font-size:34px;font-weight:bold;color:#171717;">$${params.estimatedRent.toLocaleString()}/mo</p>
                <p style="margin:0 0 18px;color:#717073;font-size:15px;">Range: $${params.rangeLow.toLocaleString()} &ndash; $${params.rangeHigh.toLocaleString()}/mo</p>
                <p style="display:inline-block;margin:0 0 24px;padding:6px 14px;background:#f5f5f6;border-radius:999px;font-size:14px;font-weight:bold;">
                  ${params.confidencePercent}% &mdash; ${params.confidenceBucketLabel}
                </p>`
      : `<p style="margin:0 0 24px;font-size:15px;line-height:1.5;">
                  We couldn't find enough comparable rentals near this property to produce an automated estimate.
                  Chris Knight will review it personally and follow up with a rent range.
                </p>`;
  const html = `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f5f5f6;font-family:Arial,Helvetica,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f6;padding:32px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px 0;">
                <p style="margin:0 0 4px;color:#717073;font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;">Free Rental Analysis</p>
                <h1 style="margin:0 0 18px;font-size:22px;">${params.propertyAddress}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px;">
                ${estimateBlock}
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 32px;">
                <a href="${params.reportUrl}" style="display:inline-block;padding:14px 24px;background:#8b0e04;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;font-size:15px;">View Full Report &amp; Comparable Properties</a>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 32px;border-top:1px solid #e4e3e6;">
                <p style="margin:24px 0 0;color:#717073;font-size:13px;">
                  Have questions, or want to talk through what it would look like to have Red Door manage this
                  property? <a href="${CALENDLY_URL}" style="color:#8b0e04;">Schedule a call with Chris Knight</a>.
                </p>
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

  return {
    from: SENDER,
    to: params.ownerEmail,
    subject: `Your rental analysis for ${raw.propertyAddress}`,
    html,
    replyTo: REPLY_TO,
  };
}

export interface LeadSimpleEmailParams {
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  /** New 2026-09-22 intake fields — context only, folded into
   * Comments per the PMW→LeadSimple field-mapping table's confirmed
   * "any other form fields go in Comments" rule (decision #6). None of
   * these feed the estimate logic itself. */
  preferredContactMethod: string;
  propertyAddress: string;
  propertyCity: string;
  propertyState: string;
  propertyZip: string;
  propertyStatus: string;
  desiredTimeline: string;
  currentRent: number | null;
  estimatedRent: number | null;
  rangeLow: number | null;
  rangeHigh: number | null;
  confidencePercent: number;
  reportUrl: string;
  /** The ad or campaign the owner came from, if the visit was tagged. */
  campaign: Campaign | null;
}

export function buildLeadSimpleEmail(params: LeadSimpleEmailParams): { from: string; to: string; subject: string; text: string } {
  // Decision #6's exact confirmed format — labeled plain-text lines,
  // lead source inferred by LeadSimple purely from the receiving
  // address, "Comments" carries everything else.
  const currentRentLine = params.currentRent != null ? ` Current/expected rent: $${params.currentRent}/mo.` : '';
  const estimateLine =
    params.estimatedRent != null
      ? `Estimated rent: $${params.estimatedRent}/mo (range $${params.rangeLow}-$${params.rangeHigh}). Confidence: ${params.confidencePercent}%.`
      : 'Estimated rent: NONE - no comparable properties found, owner was told we would follow up personally with a rent range.';
  const campaignLine = params.campaign ? ` Came from: ${describeCampaign(params.campaign)}.` : '';
  const text = `Name: ${params.ownerName}
Email: ${params.ownerEmail}
Phone Number: ${params.ownerPhone}
Address: ${params.propertyAddress}
City: ${params.propertyCity}
State: ${params.propertyState}
Zip Code: ${params.propertyZip}
Comments: Rental analysis request for ${params.propertyAddress}. ${estimateLine} Property status: ${params.propertyStatus}. Timeline: ${params.desiredTimeline}. Preferred contact: ${params.preferredContactMethod}.${currentRentLine}${campaignLine} Full report: ${params.reportUrl}`;

  return {
    from: SENDER,
    to: (isChatGptAd(params.campaign) && LEADSIMPLE_CHATGPT_ADS_ADDRESS) || LEADSIMPLE_INBOUND_ADDRESS,
    subject: 'New Lead',
    text,
  };
}

// Return-visit alert to Chris Knight (decision #5's BD alert), sent by
// the site itself through Resend since 2026-12-09. Before that, the
// Zapier BD-alert Zap's "Email by Zapier" step sent it, and it only had
// the owner's email, the address and the link to go on, so Chris
// couldn't tell who had come back. The Zap's LeadSimple note step still
// runs from the same webhook (view-tracking.ts).
//
// No deep link to the LeadSimple lead: leads are created by inbound
// email (buildLeadSimpleEmail above), so the site never learns the
// lead's ID. The email names the owner's email address to search by.
const ALERT_SENDER = '"Red Door Website" <reports@mail.rdpmindy.com>';
const ALERT_RECIPIENT = 'cknight@rdpmindy.com';
const ALERT_TIME_ZONE = 'America/Indiana/Indianapolis';

export interface ReturnVisitAlertParams {
  firstName: string | null;
  lastName: string | null;
  ownerEmail: string;
  ownerPhone: string | null;
  preferredContactMethod: string | null;
  propertyAddress: string;
  propertyCity: string;
  propertyState: string;
  propertyZip: string;
  /** rental_analyses.created_at (ISO). */
  createdAt: string;
  /** This visit (ISO). */
  visitAt: string;
  /** Distinct visits including this one and the owner's first look. */
  distinctVisitCount: number;
  /** Link that opens the report without counting as an owner visit. */
  staffReportUrl: string;
}

function formatIndyDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    timeZone: ALERT_TIME_ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatIndyDateTime(iso: string): string {
  const time = new Date(iso).toLocaleTimeString('en-US', {
    timeZone: ALERT_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  return `${formatIndyDate(iso)}, ${time}`;
}

export function buildReturnVisitAlertEmail(params: ReturnVisitAlertParams): {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
} {
  const name = [params.firstName, params.lastName].map((part) => part?.trim()).filter(Boolean).join(' ') || null;
  // Older rows and the rare blank name fall back to the email address.
  const who = name ?? params.ownerEmail;
  const phone = params.ownerPhone?.trim() || null;
  const fullAddress = `${params.propertyAddress}, ${params.propertyCity}, ${params.propertyState} ${params.propertyZip}`;
  const returns = Math.max(params.distinctVisitCount - 1, 1);
  const returnsLine = `${returns} ${returns === 1 ? 'time' : 'times'} (${params.distinctVisitCount} visits in all, counting the first time they opened it)`;
  const created = formatIndyDate(params.createdAt);
  const visit = formatIndyDateTime(params.visitAt);
  const contactPref = params.preferredContactMethod?.trim() || null;

  const subject = `${who} came back to their rental analysis: ${params.propertyAddress}, ${params.propertyCity}`;

  const rows: [string, string][] = [
    ['Name', name ? escapeHtml(name) : 'Not given'],
    ['Email', `<a href="mailto:${escapeHtml(params.ownerEmail)}" style="color:#8b0e04;">${escapeHtml(params.ownerEmail)}</a>`],
    ['Phone', phone ? `<a href="tel:${escapeHtml(phone.replace(/[^\d+]/g, ''))}" style="color:#8b0e04;">${escapeHtml(phone)}</a>` : 'Not given'],
    ...(contactPref ? ([['Prefers', escapeHtml(contactPref)]] as [string, string][]) : []),
    ['Property', escapeHtml(fullAddress)],
    ['Analysis created', escapeHtml(created)],
    ['This visit', escapeHtml(visit)],
    ['Times returned', escapeHtml(returnsLine)],
  ];

  const rowsHtml = rows
    .map(
      ([label, value]) => `<tr>
                <td style="padding:8px 16px 8px 0;color:#717073;font-size:14px;white-space:nowrap;vertical-align:top;">${label}</td>
                <td style="padding:8px 0;color:#171717;font-size:15px;">${value}</td>
              </tr>`
    )
    .join('\n              ');

  const html = `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#f5f5f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#171717;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f6;padding:24px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:8px;border-top:4px solid #8b0e04;">
            <tr>
              <td style="padding:28px 32px 8px;">
                <p style="margin:0 0 6px;color:#bc1719;font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;">Rental analysis return visit</p>
                <h1 style="margin:0 0 4px;font-size:22px;line-height:1.3;">${escapeHtml(who)} came back</h1>
                <p style="margin:0;color:#717073;font-size:15px;">${escapeHtml(fullAddress)}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 8px;">
                <table role="presentation" cellpadding="0" cellspacing="0">
              ${rowsHtml}
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px 8px;">
                <a href="${escapeHtml(params.staffReportUrl)}" style="display:inline-block;padding:12px 22px;background:#8b0e04;color:#ffffff;border-radius:8px;font-weight:bold;font-size:15px;text-decoration:none;">Open their rental analysis</a>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px 28px;color:#717073;font-size:13px;line-height:1.5;">
                Opening the analysis from this email doesn't count as one of their visits.
                In LeadSimple, search for ${escapeHtml(params.ownerEmail)} to find their lead; a note about this visit is added there too.
                Only one of these emails is sent per 24 hours for each analysis, so the count can go up by more than one between emails.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = `${who} came back to their rental analysis.

Name: ${name ?? 'Not given'}
Email: ${params.ownerEmail}
Phone: ${phone ?? 'Not given'}${contactPref ? `\nPrefers: ${contactPref}` : ''}
Property: ${fullAddress}
Analysis created: ${created}
This visit: ${visit}
Times returned: ${returnsLine}

Open their rental analysis: ${params.staffReportUrl}

Opening the analysis from this link doesn't count as one of their visits. In LeadSimple, search for ${params.ownerEmail} to find their lead; a note about this visit is added there too. Only one of these emails is sent per 24 hours for each analysis, so the count can go up by more than one between emails.`;

  return { from: ALERT_SENDER, to: ALERT_RECIPIENT, subject, html, text };
}
