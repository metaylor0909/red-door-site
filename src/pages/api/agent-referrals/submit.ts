// POST /api/agent-referrals/submit — the /agent-referrals form.
//
// 1. Turnstile, then field validation (src/lib/agent-referral/validation.ts).
// 2. Analysis-only requests run the rental analysis tool's own pipeline
//    (compute.ts) and store the report in rental_analyses, with the agent
//    as the requester (requested_by = 'agent'). If the analysis can't run
//    for a reason the agent can't fix (RentEngine's 40-calls-a-day cap,
//    an outage), the request is still stored and Chris is asked to run it
//    by hand, rather than the agent hitting an error.
// 3. The referral is stored in agent_referrals before any email is sent,
//    so it's never lost if Resend fails.
// 4. Emails: Chris; LeadSimple (only once its Realtor Referral source
//    address is set, see emails.ts); the agent (the report email for a
//    successful analysis, otherwise a confirmation).

import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { verifyTurnstileToken } from '../../../lib/rental-analysis/turnstile';
import { sendEmail } from '../../../lib/rental-analysis/resend-client';
import { computeRentalAnalysis, snapshotJson } from '../../../lib/rental-analysis/compute';
import { buildOwnerEmail } from '../../../lib/rental-analysis/emails';
import {
  AGENT_CONSENT_TEXT,
  OWNER_PERMISSION_TEXT,
  validateAgentReferral,
} from '../../../lib/agent-referral/validation';
import {
  buildAgentConfirmationEmail,
  buildLeadSimpleReferralEmail,
  buildStaffNotificationEmail,
  type AnalysisSummary,
} from '../../../lib/agent-referral/emails';

export const prerender = false;

const LOG = 'agent-referrals/submit';

function jsonError(status: number, message: string, fieldErrors?: Record<string, string>, code?: string): Response {
  return new Response(JSON.stringify({ error: message, fieldErrors, code }), {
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
  const envRecord = env as unknown as Record<string, unknown>;

  let raw: Record<string, string>;
  try {
    raw = await readBodyAsRecord(request);
  } catch {
    return jsonError(400, 'Could not read the submitted form data.');
  }

  // Spam check, same as the contact and rental analysis forms: skipped
  // with a warning only where TURNSTILE_SECRET_KEY isn't set (local dev).
  const turnstileSecret = envRecord.TURNSTILE_SECRET_KEY;
  if (typeof turnstileSecret === 'string' && turnstileSecret.length > 0) {
    const token = raw['cf-turnstile-response'];
    const passed = token ? await verifyTurnstileToken(token, turnstileSecret) : false;
    if (!token) console.warn(`[${LOG}] No Turnstile token in the submission.`);
    // The code tells the page to get a new token and try once more.
    if (!passed) return jsonError(400, 'Spam check failed. Please try again.', undefined, 'spam_check');
  } else {
    console.warn(`[${LOG}] TURNSTILE_SECRET_KEY not configured — spam check skipped.`);
  }

  const validation = validateAgentReferral(raw);
  if (!validation.valid) {
    return jsonError(422, 'Please fix the highlighted fields.', validation.errors);
  }
  const referral = validation.value;

  const db = env.DB;
  if (!db) {
    console.error(`[${LOG}] D1 binding "DB" is not configured.`);
    return jsonError(500, 'The referral form is temporarily unavailable. Please call us at 317.660.1626.');
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  // Analysis-only: run and store the report.
  let analysis: AnalysisSummary | null = null;
  let analysisToken: string | null = null;
  let analysisFailed = false;
  let estimateForEmail: Parameters<typeof buildOwnerEmail>[0] | null = null;
  if (referral.analysisOnly && referral.property) {
    const p = referral.property;
    const outcome = await computeRentalAnalysis(
      {
        street: p.propertyStreet,
        cityInput: p.propertyCityInput,
        zipInput: p.propertyZipInput,
        beds: p.propertyBeds,
        baths: p.propertyBaths,
        sqft: p.propertySqft,
        propertyType: p.propertyType,
      },
      envRecord,
      db,
      LOG
    );

    if (!outcome.ok && outcome.status === 422) {
      // The agent can fix this one (an address that didn't geocode).
      return jsonError(422, outcome.message, outcome.fieldErrors);
    }

    if (outcome.ok) {
      const { subject, result } = outcome;
      analysisToken = crypto.randomUUID();
      try {
        // The requester here is the agent, so the owner_* columns hold the
        // agent's details (see migration 0007).
        await db
          .prepare(
            `INSERT INTO rental_analyses (
              token, created_at, owner_first_name, owner_last_name, owner_email,
              owner_phone, preferred_contact_method, property_address,
              property_city, property_state, property_zip, property_lat,
              property_lon, property_beds, property_baths, property_sqft,
              property_type, property_furnished, snapshot_json, distinct_visit_count,
              contact_consent, contact_consent_text, requested_by, agent_referral_id
            ) VALUES (?, ?, ?, ?, ?, ?, 'email', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 1, ?, 'agent', ?)`
          )
          .bind(
            analysisToken,
            now,
            referral.agentFirstName,
            referral.agentLastName,
            referral.agentEmail,
            referral.agentPhone,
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
            snapshotJson(result),
            AGENT_CONSENT_TEXT,
            id
          )
          .run();
      } catch (err) {
        console.error(`[${LOG}] Failed to store the analysis:`, err);
        return jsonError(500, 'The referral form is temporarily unavailable. Please call us at 317.660.1626.');
      }

      const reportUrl = `https://www.reddoorrents.com/rental-analysis/${analysisToken}`;
      analysis = {
        reportUrl,
        estimatedRent: result.estimatedRent,
        rangeLow: result.rangeLow,
        rangeHigh: result.rangeHigh,
        confidencePercent: result.confidence.displayPercent,
      };
      estimateForEmail = {
        ownerName: `${referral.agentFirstName} ${referral.agentLastName}`,
        ownerEmail: referral.agentEmail,
        propertyAddress: subject.address,
        estimatedRent: result.estimatedRent,
        rangeLow: result.rangeLow,
        rangeHigh: result.rangeHigh,
        confidencePercent: result.confidence.displayPercent,
        confidenceBucketLabel: result.confidence.bucketLabel,
        reportUrl,
      };
    } else {
      console.error(`[${LOG}] Analysis could not run (${outcome.status}): ${outcome.message}`);
      analysisFailed = true;
    }
  }

  try {
    await db
      .prepare(
        `INSERT INTO agent_referrals (
          id, created_at, agent_first_name, agent_last_name, agent_brokerage,
          agent_email, agent_phone, owner_first_name, owner_last_name,
          owner_email, owner_phone, property_address, property_city,
          property_zip, notes, analysis_only, rental_analysis_token,
          owner_permission, owner_permission_text, agent_consent_text,
          utm_source, utm_campaign
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        now,
        referral.agentFirstName,
        referral.agentLastName,
        referral.agentBrokerage,
        referral.agentEmail,
        referral.agentPhone,
        referral.ownerFirstName,
        referral.ownerLastName,
        referral.ownerEmail,
        referral.ownerPhone,
        referral.propertyStreet,
        referral.propertyCityInput,
        referral.propertyZipInput,
        referral.notes,
        referral.analysisOnly ? 1 : 0,
        analysisToken,
        referral.ownerPermission ? 1 : 0,
        referral.ownerPermission ? OWNER_PERMISSION_TEXT : null,
        AGENT_CONSENT_TEXT,
        referral.utmSource,
        referral.utmCampaign
      )
      .run();
  } catch (err) {
    console.error(`[${LOG}] Failed to store the referral:`, err);
    return jsonError(500, 'The referral form is temporarily unavailable. Please call us at 317.660.1626.');
  }

  const resendKey = envRecord.RESEND_API_KEY;
  if (typeof resendKey === 'string' && resendKey.length > 0) {
    const leadSimpleEmail = buildLeadSimpleReferralEmail(referral, analysis);
    if (leadSimpleEmail) {
      try {
        await sendEmail(leadSimpleEmail, resendKey);
      } catch (err) {
        console.error(`[${LOG}] LeadSimple email failed to send:`, err);
      }
    } else {
      console.warn(`[${LOG}] LeadSimple Realtor Referral address not set — lead not sent to LeadSimple.`);
    }

    try {
      await sendEmail(
        buildStaffNotificationEmail(referral, analysis, leadSimpleEmail !== null, analysisFailed),
        resendKey
      );
    } catch (err) {
      console.error(`[${LOG}] Notification email failed to send:`, err);
    }

    try {
      await sendEmail(
        estimateForEmail ? buildOwnerEmail(estimateForEmail) : buildAgentConfirmationEmail(referral, analysisFailed),
        resendKey
      );
    } catch (err) {
      console.error(`[${LOG}] Agent email failed to send:`, err);
    }
  } else {
    console.warn(`[${LOG}] RESEND_API_KEY not configured — emails skipped.`);
  }

  const kind = referral.analysisOnly ? (analysisToken ? 'analysis' : 'analysis-pending') : 'referral';
  const params = new URLSearchParams({ type: kind });
  if (analysisToken) params.set('report', analysisToken);
  return new Response(JSON.stringify({ ok: true, redirectUrl: `/agent-referrals/thank-you?${params}` }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
};
