-- Agent referral form (/agent-referrals, Dec 2026). Every submission is
-- stored here before any email is sent, same as contact_submissions, so a
-- referral is never lost if Resend fails. This is also the only record of
-- WHICH agent referred each owner: LeadSimple tags the source from its
-- inbound address, and the agent's details only reach it as Comments text.
-- That record is what Red Door needs to send a client back to their agent
-- later. See src/pages/api/agent-referrals/submit.ts.

CREATE TABLE IF NOT EXISTS agent_referrals (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,

  agent_first_name TEXT NOT NULL,
  agent_last_name TEXT NOT NULL,
  agent_brokerage TEXT NOT NULL,
  agent_email TEXT NOT NULL,
  agent_phone TEXT NOT NULL,

  -- Null when the agent asked for an analysis only.
  owner_first_name TEXT,
  owner_last_name TEXT,
  owner_email TEXT,
  owner_phone TEXT,

  property_address TEXT NOT NULL,
  property_city TEXT NOT NULL,
  property_zip TEXT NOT NULL,
  notes TEXT,

  -- 1 = "Just run a rental analysis for me": the report goes to the agent
  -- and Red Door does not contact the owner.
  analysis_only INTEGER NOT NULL DEFAULT 0,
  -- The report's rental_analyses.token, when an analysis ran.
  rental_analysis_token TEXT,

  -- The agent confirmed the owner agreed to hear from Red Door. 0 for
  -- analysis-only submissions, where no owner is contacted.
  owner_permission INTEGER NOT NULL DEFAULT 0,
  owner_permission_text TEXT,
  -- The agent's consent to be contacted themselves, with the exact wording
  -- shown, as rental_analyses.contact_consent_text does.
  agent_consent_text TEXT NOT NULL,

  -- utm_source / utm_campaign from the page URL, so outreach campaign
  -- referrals can be told apart from agents who found the page.
  utm_source TEXT,
  utm_campaign TEXT
);

-- Analysis-only referrals store their report in rental_analyses like any
-- other. The requester there is the agent, not the owner, so the owner_*
-- columns hold the agent's details on those rows. requested_by says which.
ALTER TABLE rental_analyses ADD COLUMN requested_by TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE rental_analyses ADD COLUMN agent_referral_id TEXT;
