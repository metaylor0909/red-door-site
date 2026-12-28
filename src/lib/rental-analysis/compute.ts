// Decision #8 steps 2 and 4-8: geocode the address, pull and blend comps,
// and run the estimate. Pulled out of /api/rental-analysis/submit on
// 2026-12-09 so the agent referral form's "just run a rental analysis"
// option (/api/agent-referrals/submit) runs exactly the same pipeline
// instead of a copy of it. Each caller still stores the snapshot and sends
// its own emails, since who the report is for differs between them.
//
// Costs: each run makes one RentEngine comps call ($0.50, 40 a day across
// every caller) and, when configured, one RentCast call. Callers must have
// passed Turnstile (or the Hub's signature check, src/lib/hub/auth.ts) and
// field validation before calling this.

import { geocodeAddress } from './geocode';
import { fetchComps } from './rentengine-client';
import { fetchRentCastComps } from './rentcast-comps-client';
import { mergeCompPools } from './comp-selection';
import { analyze } from './analyze';
import { requireEnvString } from './env';
import type { PropertyType } from './validation';
import type { SubjectProperty } from './types';

export interface AnalysisPropertyInput {
  street: string;
  cityInput: string;
  zipInput: string;
  beds: number;
  baths: number;
  sqft: number;
  propertyType: PropertyType;
}

export type AnalysisOutcome =
  | { ok: true; subject: SubjectProperty; result: Awaited<ReturnType<typeof analyze>> }
  | { ok: false; status: number; message: string; fieldErrors?: Record<string, string> };

const UNAVAILABLE = 'Rental analysis is temporarily unavailable. Please try again later.';

export async function computeRentalAnalysis(
  property: AnalysisPropertyInput,
  envRecord: Record<string, unknown>,
  db: D1Database,
  logPrefix: string
): Promise<AnalysisOutcome> {
  // Step 2: geocode the address.
  let mapboxToken: string;
  try {
    mapboxToken = requireEnvString(envRecord, 'MAPBOX_TOKEN');
  } catch (err) {
    console.error(err);
    return { ok: false, status: 500, message: UNAVAILABLE };
  }

  let geocoded;
  try {
    // Street/city/zip are three separate fields (2026-09-22 intake
    // redesign) instead of one freeform address + optional unit field —
    // joined back into a single query string purely for Mapbox, which
    // still returns the canonical geocoded city/state/zip used below
    // (not the raw user-typed city/zip, which only exist to disambiguate
    // the geocode search and aren't stored separately).
    geocoded = await geocodeAddress(
      [property.street, property.cityInput, property.zipInput].filter(Boolean).join(', '),
      mapboxToken
    );
  } catch (err) {
    console.error(err);
    return { ok: false, status: 502, message: 'Could not verify that address right now. Please try again shortly.' };
  }
  if (!geocoded) {
    return {
      ok: false,
      status: 422,
      message: 'Could not locate that address.',
      fieldErrors: { property_street: 'Double-check the address and try again.' },
    };
  }

  const subject: SubjectProperty = {
    address: property.street,
    unit_number: null,
    city: geocoded.city,
    state: geocoded.state,
    zip: geocoded.zip,
    latitude: geocoded.latitude,
    longitude: geocoded.longitude,
    beds: property.beds,
    baths: property.baths,
    sqft: property.sqft,
    property_type: property.propertyType,
    furnished: false,
    // Condo and multi-family read as "part of a complex" for decision
    // #1's same-building-first path; determineIsMultiUnit also checks
    // the fetched pool itself for co-located units, so this is a
    // starting signal, not the only one. Townhome/duplex/single-family/
    // other default to false — a townhome or duplex isn't reliably
    // "one of many similar units at this address" the way a condo or
    // multi-family property is.
    in_apartment_complex: property.propertyType === 'condo' || property.propertyType === 'multi-family',
  };

  // Steps 4-7: fetch comps (one RentEngine call) and run the cascade.
  let rentEngineKey: string;
  try {
    rentEngineKey = requireEnvString(envRecord, 'RENTENGINE_RENTAL_ANALYSIS_KEY');
  } catch (err) {
    console.error(err);
    return { ok: false, status: 500, message: UNAVAILABLE };
  }
  const accountId = envRecord.RENTENGINE_ACCOUNT_ID;

  let comps;
  try {
    comps = await fetchComps(subject.latitude, subject.longitude, {
      apiKey: rentEngineKey,
      accountId: typeof accountId === 'string' ? accountId : undefined,
    });
  } catch (err) {
    console.error(err);
    return { ok: false, status: 502, message: 'Could not pull comparable properties right now. Please try again shortly.' };
  }

  // Second comp source, added 2026-09-22 — RentEngine's own pool landed
  // too thin on real submissions (1-4 usable comps) even after this
  // tool's property-type/status bugs were fixed; a real side-by-side
  // pull confirmed RentCast's /avm/rent/long-term returns 20+ tightly-
  // matched comps for the same addresses. Merged in (deduped by street
  // address, RentEngine wins collisions) BEFORE the cascade runs, so
  // comp-selection.ts's existing radius/date/beds/property-type filters
  // apply to the combined pool uniformly — see mergeCompPools() and
  // rentcast-comps-client.ts's own header for the full reasoning,
  // including why RentCast's 'Inactive' comps are NOT treated as
  // confirmed leases. Graceful skip if the key isn't configured or the
  // call fails — RentEngine alone is still enough to run the estimate.
  const rentCastKey = envRecord.RENTCAST_API_KEY;
  const hasRentCast = typeof rentCastKey === 'string' && rentCastKey.length > 0;
  if (hasRentCast) {
    const rentCastComps = await fetchRentCastComps(subject, { apiKey: rentCastKey });
    comps = mergeCompPools(comps, rentCastComps);
  } else {
    console.warn(`[${logPrefix}] RENTCAST_API_KEY not configured — RentCast comp blend skipped.`);
  }

  // Step 8: decision #10's bedroom adjustment. Graceful skip if not
  // configured: the estimate still works, ±1-bed comps just enter the
  // median unadjusted.
  const bedroomAdjustmentContext = hasRentCast ? { db, rentCastApiKey: rentCastKey } : undefined;
  if (!bedroomAdjustmentContext) {
    console.warn(`[${logPrefix}] RENTCAST_API_KEY not configured — bedroom adjustment skipped.`);
  }

  const result = await analyze(comps, subject, bedroomAdjustmentContext);
  return { ok: true, subject, result };
}

/** The snapshot stored in rental_analyses.snapshot_json, which the report
 * page renders (decision #5's "snapshot, not live" rule). */
export function snapshotJson(result: Awaited<ReturnType<typeof analyze>>): string {
  return JSON.stringify({
    comps: result.comps,
    estimatedRent: result.estimatedRent,
    rangeLow: result.rangeLow,
    rangeHigh: result.rangeHigh,
    confidence: result.confidence,
    isMultiUnitPath: result.isMultiUnitPath,
  });
}
