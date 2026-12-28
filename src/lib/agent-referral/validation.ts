// Validates an /agent-referrals submission. Pure function, like
// rental-analysis/validation.ts, so it can be tested on plain objects.
//
// Two modes, picked by the page's tabs (the hidden analysis_only field):
// - Referral: owner name plus an email or phone are required, and the agent
//   must confirm the owner agreed to hear from Red Door. Property type,
//   beds, baths and square footage aren't asked for.
// - Analysis only: the estimate pipeline needs property type, beds, baths
//   and square footage, so those are required. Owner details and notes
//   (which could name the owner) are dropped here even if a request
//   includes them, so they're never stored, emailed or sent to LeadSimple.

import {
  EMAIL_PATTERN,
  readAddressFields,
  readPropertyDetails,
  readString,
  type PropertyDetails,
} from '../rental-analysis/validation';

/** The agent's consent to be contacted themselves. Adapted from the rental
 * analysis form's attorney-approved wording (CONTACT_CONSENT_TEXT); the
 * adaptation hasn't been reviewed yet. Stored with each submission. */
export const AGENT_CONSENT_TEXT =
  'I agree that Red Door Property Management may contact me by phone, email, or text about this referral. Message and data rates may apply.';

/** An agent can't give consent to texts on the owner's behalf, so this
 * confirms permission for a call or email only. Stored with each
 * referral. Not yet reviewed by Red Door's attorney. */
export const OWNER_PERMISSION_TEXT =
  'My client knows I’m referring them and has agreed to hear from Red Door Property Management by phone or email.';

export interface AgentReferral {
  agentFirstName: string;
  agentLastName: string;
  agentBrokerage: string;
  agentEmail: string;
  agentPhone: string;
  ownerFirstName: string | null;
  ownerLastName: string | null;
  ownerEmail: string | null;
  ownerPhone: string | null;
  propertyStreet: string;
  propertyCityInput: string;
  propertyZipInput: string;
  notes: string | null;
  analysisOnly: boolean;
  ownerPermission: boolean;
  /** Only when analysisOnly: what the estimate needs. */
  property: PropertyDetails | null;
  utmSource: string | null;
  utmCampaign: string | null;
}

export type AgentReferralValidation =
  | { valid: true; value: AgentReferral }
  | { valid: false; errors: Record<string, string> };

function isChecked(raw: Record<string, string>, key: string): boolean {
  const value = readString(raw, key);
  return value === 'on' || value === 'true';
}

function orNull(value: string): string | null {
  return value ? value : null;
}

export function validateAgentReferral(raw: Record<string, string>): AgentReferralValidation {
  const errors: Record<string, string> = {};
  const analysisOnly = isChecked(raw, 'analysis_only');

  const agentFirstName = readString(raw, 'agent_first_name');
  if (!agentFirstName) errors.agent_first_name = 'First name is required.';
  const agentLastName = readString(raw, 'agent_last_name');
  if (!agentLastName) errors.agent_last_name = 'Last name is required.';
  const agentBrokerage = readString(raw, 'agent_brokerage');
  if (!agentBrokerage) errors.agent_brokerage = 'Brokerage is required.';
  const agentEmail = readString(raw, 'agent_email');
  if (!agentEmail || !EMAIL_PATTERN.test(agentEmail)) errors.agent_email = 'A valid email is required.';
  const agentPhone = readString(raw, 'agent_phone');
  if (!agentPhone) errors.agent_phone = 'Phone number is required.';

  const readReferralOnly = (key: string) => (analysisOnly ? '' : readString(raw, key));
  const ownerFirstName = readReferralOnly('owner_first_name');
  const ownerLastName = readReferralOnly('owner_last_name');
  const ownerEmail = readReferralOnly('owner_email');
  const ownerPhone = readReferralOnly('owner_phone');
  if (ownerEmail && !EMAIL_PATTERN.test(ownerEmail)) errors.owner_email = 'Check the owner’s email address.';
  if (!analysisOnly) {
    if (!ownerFirstName) errors.owner_first_name = 'Owner’s first name is required.';
    if (!ownerLastName) errors.owner_last_name = 'Owner’s last name is required.';
    if (!ownerEmail && !ownerPhone) errors.owner_email = 'Add the owner’s email or phone number.';
  }

  // Analysis-only needs the full property details; a referral only the
  // address.
  let property: PropertyDetails | null = null;
  let address;
  if (analysisOnly) {
    property = readPropertyDetails(raw, errors);
    address = property;
  } else {
    address = readAddressFields(raw, errors);
  }

  const ownerPermission = isChecked(raw, 'owner_permission');
  if (!analysisOnly && !ownerPermission) {
    errors.owner_permission = 'Please confirm your client has agreed to hear from us.';
  }

  if (!isChecked(raw, 'agent_consent')) {
    errors.agent_consent = 'Please agree to be contacted about this referral.';
  }

  if (Object.keys(errors).length > 0) return { valid: false, errors };

  return {
    valid: true,
    value: {
      agentFirstName,
      agentLastName,
      agentBrokerage,
      agentEmail,
      agentPhone,
      ownerFirstName: orNull(ownerFirstName),
      ownerLastName: orNull(ownerLastName),
      ownerEmail: orNull(ownerEmail),
      ownerPhone: orNull(ownerPhone),
      propertyStreet: address.propertyStreet,
      propertyCityInput: address.propertyCityInput,
      propertyZipInput: address.propertyZipInput,
      notes: orNull(readReferralOnly('notes')),
      analysisOnly,
      // Not recorded for analysis-only: no owner is contacted.
      ownerPermission: !analysisOnly && ownerPermission,
      property,
      utmSource: orNull(readString(raw, 'utm_source').slice(0, 100)),
      utmCampaign: orNull(readString(raw, 'utm_campaign').slice(0, 100)),
    },
  };
}
