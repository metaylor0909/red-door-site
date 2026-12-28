// Reads the Hub's rental analysis request. The accepted values are the
// public form's own (readPropertyDetails), under the Hub's field names.
import { readPropertyDetails } from '../rental-analysis/validation';
import type { AnalysisPropertyInput } from '../rental-analysis/compute';

const FIELDS = {
  street: { type: 'string', formField: 'property_street' },
  city: { type: 'string', formField: 'property_city_input' },
  zip: { type: 'string', formField: 'property_zip_input' },
  beds: { type: 'number', formField: 'property_beds' },
  baths: { type: 'number', formField: 'property_baths' },
  sqft: { type: 'number', formField: 'property_sqft' },
  propertyType: { type: 'string', formField: 'property_type' },
} as const;

export type HubAnalysisRequest =
  | { valid: true; property: AnalysisPropertyInput }
  | { valid: false; errors: Record<string, string> };

/** Renames the form's field names in an error list to the Hub's. */
export function toHubFieldErrors(formErrors: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(formErrors).map(([formField, message]) => [
      Object.entries(FIELDS).find(([, f]) => f.formField === formField)?.[0] ?? formField,
      message,
    ])
  );
}

export function parseHubAnalysisRequest(rawBody: string): HubAnalysisRequest {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    body = null;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { valid: false, errors: { body: 'Send a JSON object.' } };
  }

  const errors: Record<string, string> = {};
  // Unknown fields are refused, not ignored: no owner or tenant details
  // should ever be sent here, and this is what catches it if they are.
  for (const name of Object.keys(body)) {
    if (!Object.hasOwn(FIELDS, name)) errors[name] = 'This field is not accepted.';
  }

  const raw: Record<string, string> = {};
  for (const [name, { type, formField }] of Object.entries(FIELDS)) {
    const value = (body as Record<string, unknown>)[name];
    if (value === undefined || value === null) continue;
    if (typeof value !== type) errors[name] = `Must be a ${type}.`;
    else raw[formField] = String(value);
  }

  const formErrors: Record<string, string> = {};
  const details = readPropertyDetails(raw, formErrors);
  const allErrors = { ...toHubFieldErrors(formErrors), ...errors };
  if (Object.keys(allErrors).length > 0) return { valid: false, errors: allErrors };

  return {
    valid: true,
    property: {
      street: details.propertyStreet,
      cityInput: details.propertyCityInput,
      zipInput: details.propertyZipInput,
      beds: details.propertyBeds,
      baths: details.propertyBaths,
      sqft: details.propertySqft,
      propertyType: details.propertyType,
    },
  };
}
