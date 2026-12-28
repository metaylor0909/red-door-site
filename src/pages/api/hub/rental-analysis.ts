// POST /api/hub/rental-analysis: the public form's calculation for Red
// Door's internal Hub, for homes whose lease is coming up for renewal.
//
// These owners are already clients, so nothing here is a lead: no email, no
// LeadSimple lead, no webhook, and no person's details stored. The report is
// saved (requested_by = 'hub') only so ./rental-analysis/[reportId]/pdf.ts
// can print it. Never log the address.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { authenticateHubRequest, hubJson } from '../../../lib/hub/auth';
import { parseHubAnalysisRequest, toHubFieldErrors } from '../../../lib/hub/analysis-request';
import { HUB_DAILY_ANALYSIS_LIMIT, hubCapDay, returnHubAnalysis, takeHubAnalysis } from '../../../lib/hub/daily-cap';
import { computeRentalAnalysis, snapshotJson } from '../../../lib/rental-analysis/compute';

export const prerender = false;

const LOG = 'hub/rental-analysis';
const UNAVAILABLE = 'Rental analysis is temporarily unavailable. Please try again later.';

export const POST: APIRoute = async ({ request }) => {
  const envRecord = env as unknown as Record<string, unknown>;
  const auth = await authenticateHubRequest(request, envRecord);
  if (!auth.ok) return auth.response;

  const parsed = parseHubAnalysisRequest(auth.rawBody);
  if (!parsed.valid) {
    return hubJson(422, {
      error: `Check these fields: ${Object.keys(parsed.errors).join(', ')}.`,
      fieldErrors: parsed.errors,
    });
  }

  const db = env.DB;
  const day = hubCapDay();
  try {
    if (!(await takeHubAnalysis(db, day))) {
      return hubJson(429, { error: `The Hub has run its ${HUB_DAILY_ANALYSIS_LIMIT} rental analyses for today.` });
    }
  } catch (err) {
    // No counter means no cap, so stop rather than spend the form's share.
    console.error(`[${LOG}] Could not read the daily counter:`, err);
    return hubJson(500, { error: UNAVAILABLE });
  }

  const outcome = await computeRentalAnalysis(parsed.property, envRecord, db, LOG);
  if (!outcome.ok) {
    if (outcome.status === 422) {
      await returnHubAnalysis(db, day).catch((err) => console.error(`[${LOG}] Could not update the counter:`, err));
    }
    return hubJson(outcome.status, {
      error: outcome.message,
      ...(outcome.fieldErrors && { fieldErrors: toHubFieldErrors(outcome.fieldErrors) }),
    });
  }
  const { subject, result } = outcome;

  const reportId = crypto.randomUUID();
  const ranAt = new Date().toISOString();
  try {
    // owner_email can't be null, so it's empty. Every other person column is
    // left null.
    await db
      .prepare(
        `INSERT INTO rental_analyses (
          token, created_at, owner_email, property_address, property_city,
          property_state, property_zip, property_lat, property_lon,
          property_beds, property_baths, property_sqft, property_type,
          property_furnished, snapshot_json, distinct_visit_count, requested_by
        ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 'hub')`
      )
      .bind(
        reportId,
        ranAt,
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
        snapshotJson(result)
      )
      .run();
  } catch (err) {
    console.error(`[${LOG}] Could not save the report:`, err);
    return hubJson(500, { error: UNAVAILABLE });
  }

  return hubJson(200, {
    estimatedRent: result.estimatedRent,
    rangeLow: result.rangeLow,
    rangeHigh: result.rangeHigh,
    confidence: { percent: result.confidence.displayPercent, label: result.confidence.bucketLabel },
    comps: result.comps.map((c) => ({
      address: c.address,
      rent: c.rent,
      beds: c.beds,
      baths: c.baths,
      sqft: c.sqft,
      status: c.status,
      date: c.date_rented,
      source: c.source ?? 'rentengine',
    })),
    ranAt,
    reportId,
  });
};
