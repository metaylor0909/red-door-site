// POST /api/rental-analysis/submit — decision #8's intake pipeline.
// See claude/rental-analysis-tool-build.md, decision #8, "Submit-flow
// pipeline" for the numbered steps this follows.
//
// Steps wired up so far: 1 (Turnstile), 2 (geocode), 3 (validate fields),
// 4 (comp-selection cascade), 5-6 (blend fallback + estimate), 7
// (confidence score), 8 (decision #10's RentCast bedroom adjustment), 11
// (store snapshot in D1), 12 (Resend owner email + LeadSimple lead-
// creation email). Step 9's old market-context panels (supply/demand
// ratio, time-to-lease) were dropped 2026-09-22 — see this function's own
// note further down for why — and replaced on the report page with
// RentCast city-level trend data, computed fresh per page view rather
// than stored here. Deliberately NOT yet wired: step 10 (cross-sell
// content — the homes-for-rent listings feed it needs hasn't been built
// in Astro at all yet), and the Zapier BD-alert webhook (that's the
// [token] report page's concern, on return visits — see
// view-tracking.ts). Missing RESEND_API_KEY or RENTCAST_API_KEY degrade
// gracefully (skip sending / skip the bedroom adjustment) rather than
// failing the submission — only Mapbox and RentEngine are hard
// requirements, since the core estimate can't be computed without them.

import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { CONTACT_CONSENT_TEXT, validateIntake } from '../../../lib/rental-analysis/validation';
import { readCampaign } from '../../../lib/campaign';
import { verifyTurnstileToken } from '../../../lib/rental-analysis/turnstile';
import { computeRentalAnalysis, snapshotJson } from '../../../lib/rental-analysis/compute';
import { sendEmail } from '../../../lib/rental-analysis/resend-client';
import { buildOwnerEmail, buildLeadSimpleEmail } from '../../../lib/rental-analysis/emails';

export const prerender = false;

function jsonError(status: number, message: string, fieldErrors?: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: message, fieldErrors }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function readBodyAsRecord(request: Request): Promise<Record<string, string>> {
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const body = (await request.json()) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, String(v ?? '')]));
  }
  const form = await request.formData();
  return Object.fromEntries(Array.from(form.entries()).map(([k, v]) => [k, String(v)]));
}

export const POST: APIRoute = async ({ request }) => {
  // `wrangler types` only knows about vars it can see in .env (Sanity's),
  // not the .dev.vars secrets this route also needs — cast once here
  // rather than repeating the escape hatch at every lookup below.
  const envRecord = env as unknown as Record<string, unknown>;

  let raw: Record<string, string>;
  try {
    raw = await readBodyAsRecord(request);
  } catch {
    return jsonError(400, 'Could not read the submitted form data.');
  }

  // Step 1: spam check. Cloudflare Turnstile is required per CLAUDE.md's
  // forms decision, not optional — but this environment doesn't have a
  // secret key yet, so verification is skipped (with a loud server-side
  // warning) rather than blocking all development. Do not ship this
  // fallback: set TURNSTILE_SECRET_KEY before this form goes live.
  const turnstileSecret = envRecord.TURNSTILE_SECRET_KEY;
  if (typeof turnstileSecret === 'string' && turnstileSecret.length > 0) {
    // Turnstile auto-injects its solved token into the widget's own
    // hidden `cf-turnstile-response` input once solved — that's the real
    // field name to read. A previous version of this form tried to copy
    // the token into a separate `turnstile_token` field via a
    // `data-callback` JS function that was never actually defined
    // anywhere, so that field stayed permanently empty and every real
    // submission failed this check once TURNSTILE_SECRET_KEY was set —
    // found and fixed 2026-09-22 (same bug copied into the contact form).
    const token = raw['cf-turnstile-response'];
    // `Astro.clientAddress` isn't supported by this adapter version — the
    // `remoteip` param to Turnstile's siteverify is optional, so this
    // still verifies the token, just without binding it to the caller's IP.
    const passed = token ? await verifyTurnstileToken(token, turnstileSecret) : false;
    if (!passed) return jsonError(400, 'Spam check failed. Please try again.');
  } else {
    console.warn('[rental-analysis/submit] TURNSTILE_SECRET_KEY not configured — spam check skipped.');
  }

  // Step 3: validate the property/owner fields.
  const validation = validateIntake(raw);
  if (!validation.valid) {
    return jsonError(422, 'Please fix the highlighted fields.', validation.errors);
  }
  const intake = validation.value;

  const db = env.DB;
  if (!db) {
    console.error('[rental-analysis/submit] D1 binding "DB" is not configured.');
    return jsonError(500, 'Rental analysis is temporarily unavailable. Please try again later.');
  }

  // Steps 2 and 4-8: geocode, pull and blend comps, run the estimate.
  // Shared with the agent referral form's analysis-only option — see
  // compute.ts.
  const outcome = await computeRentalAnalysis(
    {
      street: intake.propertyStreet,
      cityInput: intake.propertyCityInput,
      zipInput: intake.propertyZipInput,
      beds: intake.propertyBeds,
      baths: intake.propertyBaths,
      sqft: intake.propertySqft,
      propertyType: intake.propertyType,
    },
    envRecord,
    db,
    'rental-analysis/submit'
  );
  if (!outcome.ok) return jsonError(outcome.status, outcome.message, outcome.fieldErrors);
  const { subject, result } = outcome;

  // Step 11: store the snapshot. (Step 9's old market-context panels —
  // supply/demand ratio and time-to-lease, both derived from RentEngine's
  // `rented` comps — were dropped 2026-09-22: RentEngine's comp pool had
  // ~zero confirmed-leased comps for either real demo address, so both
  // panels were computing off empty data. Replaced on the report page
  // with RentCast's city-level trend data instead — see
  // rentcast-blend.ts's loadBlendedCityTrend(), read fresh on each page
  // view like the rest of the RentCast city sections, not snapshotted.)
  const token = crypto.randomUUID();
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO rental_analyses (
        token, created_at, owner_first_name, owner_last_name, owner_email,
        owner_phone, preferred_contact_method, property_address,
        property_city, property_state, property_zip, property_lat,
        property_lon, property_beds, property_baths, property_sqft,
        property_type, property_furnished, property_status,
        desired_timeline, current_rent, snapshot_json, distinct_visit_count,
        contact_consent, contact_consent_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)`
    )
    .bind(
      token,
      now,
      intake.ownerFirstName,
      intake.ownerLastName,
      intake.ownerEmail,
      intake.ownerPhone,
      intake.preferredContactMethod,
      subject.address,
      subject.city,
      subject.state,
      subject.zip,
      subject.latitude,
      subject.longitude,
      subject.beds,
      subject.baths,
      subject.sqft,
      subject.property_type,
      subject.furnished ? 1 : 0,
      intake.propertyStatus,
      intake.desiredTimeline,
      intake.currentRent,
      snapshotJson(result),
      // contact_consent = 1 (validateIntake rejects the form without it)
      CONTACT_CONSENT_TEXT
    )
    .run();

  // Step 12: send the owner's headline email and create the LeadSimple
  // lead. A send failure shouldn't fail the whole submission — the
  // report is already stored and the owner can still be redirected to
  // it; per the build brief, the report existing and arriving fast
  // matters more than any single delivery path being perfect.
  const relativeReportUrl = `/rental-analysis/${token}`;
  const absoluteReportUrl = `https://www.reddoorrents.com${relativeReportUrl}`;
  const resendKey = envRecord.RESEND_API_KEY;
  if (typeof resendKey === 'string' && resendKey.length > 0) {
    try {
      await sendEmail(
        buildOwnerEmail({
          ownerName: `${intake.ownerFirstName} ${intake.ownerLastName}`,
          ownerEmail: intake.ownerEmail,
          propertyAddress: subject.address,
          estimatedRent: result.estimatedRent,
          rangeLow: result.rangeLow,
          rangeHigh: result.rangeHigh,
          confidencePercent: result.confidence.displayPercent,
          confidenceBucketLabel: result.confidence.bucketLabel,
          reportUrl: absoluteReportUrl,
        }),
        resendKey
      );
    } catch (err) {
      console.error('[rental-analysis/submit] Owner email failed to send:', err);
    }

    try {
      await sendEmail(
        buildLeadSimpleEmail({
          ownerName: `${intake.ownerFirstName} ${intake.ownerLastName}`,
          ownerEmail: intake.ownerEmail,
          ownerPhone: intake.ownerPhone,
          preferredContactMethod: intake.preferredContactMethod,
          propertyAddress: subject.address,
          propertyCity: subject.city,
          propertyState: subject.state,
          propertyZip: subject.zip,
          propertyStatus: intake.propertyStatus,
          desiredTimeline: intake.desiredTimeline,
          currentRent: intake.currentRent,
          estimatedRent: result.estimatedRent,
          rangeLow: result.rangeLow,
          rangeHigh: result.rangeHigh,
          confidencePercent: result.confidence.displayPercent,
          reportUrl: absoluteReportUrl,
          campaign: readCampaign(raw),
        }),
        resendKey
      );
    } catch (err) {
      console.error('[rental-analysis/submit] LeadSimple lead email failed to send:', err);
    }
  } else {
    console.warn('[rental-analysis/submit] RESEND_API_KEY not configured — owner/LeadSimple emails skipped.');
  }

  return new Response(
    JSON.stringify({ token, reportUrl: relativeReportUrl, redirectUrl: '/rental-analysis/thank-you' }),
    {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    }
  );
};
