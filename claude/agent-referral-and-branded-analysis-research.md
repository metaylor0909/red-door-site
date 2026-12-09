# Agent referral form and branded rental-analysis link: research

Dec 9, 2026. Answers the "Realtor referral form and branded CMA link" brief.
Step 1 (the referral form) was built the same day at `/agent-referrals`
(`src/pages/agent-referrals.astro`, `src/pages/api/agent-referrals/submit.ts`,
`src/lib/agent-referral/`). Step 2 and the rent-vs-sell idea are not built.

## Summary

- **Step 1 (referral form) is small and low-risk.** It reuses what the
  contact form and rental analysis tool already do: Turnstile, Resend, and
  LeadSimple's email-to-lead parser. Roughly 1–1.5 days of build time, plus
  one admin step in LeadSimple: create a "Realtor Referral" source to get its
  inbound address.
- **Step 2 (pre-filled, branded link) is feasible.** Instantly can put a
  unique link in each email from a lead-list column. The branding itself is
  easy to build. The real blockers are not code:
  1. RentEngine's comps API is capped at **40 calls a day**, shared with the
     owner-facing tool.
  2. Brokerage logos are trademarks, and franchise brands restrict how
     others use them.
  3. Email security scanners click every link, so nothing expensive can run
     when a link is merely opened.
- **The rent-vs-sell idea mostly exists already.** `/rent-vs-sell` is live
  (the Wealth Architect calculator). What's missing is a page for the "my
  listing isn't selling" situation. Write that as a guide page that sends
  people to the existing calculator and the rental analysis. Don't build a
  second calculator.

## Naming: say "agent", not "realtor", on the site

REALTOR® is the National Association of Realtors' trademark, and it is meant
for NAR members only, not as a word for every agent. Use "real estate agent"
in the URL, the headings and the copy. Internal notes can keep saying
"realtor".

For the same reason, don't call the report a "CMA" on the page. A CMA usually
means a sale-price analysis prepared by the listing licensee. Call it a
"rental analysis" or "rent estimate", which is what it is.

---

## Step 1: the agent referral form

### Fields

| Group | Fields | Notes |
|---|---|---|
| Agent | Name, brokerage, email, phone | All required |
| Owner | Name, email, phone | Email or phone required, not both |
| Property | Street, city, ZIP | Reuse the existing Google Places autocomplete |
| Other | Notes | Optional |
| Checkbox | "Just run a rental analysis for me — don't contact the owner yet" | See below |
| Checkbox | "My client has agreed to hear from Red Door" | Required unless analysis-only |

**The analysis-only checkbox changes the form.** The estimate pipeline can't
run on an address alone: `validateIntake` requires property type, bedrooms,
bathrooms and square footage. Ticking the box should:

- reveal those four fields;
- make the owner fields optional;
- run the existing analysis with the **agent** as the recipient, and email
  them the report link.

**The owner-permission checkbox matters for texting.** The rental analysis
tool's consent wording (`CONTACT_CONSENT_TEXT`, approved by an attorney on
Oct 20) is consent the person gives for themselves. An agent cannot give SMS
consent on an owner's behalf. Until the owner consents directly, Red Door's
first contact with a referred owner should be a phone call or email, not an
automated text. Run the checkbox wording past the same attorney.

### Where submissions go

1. **LeadSimple, under a new "Realtor Referral" source.** LeadSimple sets the
   lead source from the inbound address an email is sent to, never from the
   email body. So someone needs to create the source in LeadSimple
   (Settings → Sources → Add Source) and send over its address. The email
   follows the same documented "New Lead" format the rental analysis tool
   already uses (`src/lib/rental-analysis/emails.ts`):
   - Name, Email and Phone Number are the **owner's**, because the owner is
     the lead.
   - Address, City, State and Zip Code are the property's.
   - Comments holds:
     `Referred by Jane Smith (F.C. Tucker), jane@…, 317-… · Notes: …`
   - In analysis-only mode the lead is the **agent**, and Comments says
     "Analysis only — do not contact owner" plus the report link.
2. **A notification to Chris**, the same way the contact form's owner
   inquiries reach him today.
3. **A confirmation email to the agent** saying what happens next, and when.
4. **A row in a D1 `agent_referrals` table** (D1 is already bound as `DB`).

**Why the D1 table: LeadSimple can only track the source.** Because the
referring agent lives in the Comments text, LeadSimple can report how many
leads came from agent referrals, but not which agent sent each one. The D1
table keeps that record. It's also the record Red Door needs later to keep
the "we return your client" promise.

### Reassurance copy: "we return your client"

Red Door also runs a sales brokerage (reddoorindy.com). An agent's first worry
will be that Red Door's own agents end up selling the home later. A vague "we
respect your relationship" won't answer that. The promise needs to be
specific, for example:

> We manage the rental. When your client is ready to sell, or to buy their
> next home, we send them back to you.

**This needs a leadership decision before it goes on the page:**

- Will Red Door's sales side commit to this in writing?
- What happens when a referred owner contacts the sales team directly?

No referral-fee guarantee, as the brief says. If any referral compensation is
ever offered, Indiana license law requires it to be paid broker-to-broker.
Confirm that with Red Door's managing broker.

### Effort

About 1–1.5 days. It's modeled on `src/pages/api/contact/submit.ts`, and
analysis-only mode calls the existing analysis pipeline (see the Step 2
refactor below).

---

## Where it should live, and whether to index it

**Recommendation: `/agent-referrals`, kept out of the header.**

- Add one footer link, "For real estate agents".
- Include it in the sitemap.
- Let search engines index it.

The outreach campaign links straight to it, with UTM parameters so GTM/GA
attributes the visits.

**Why add the footer link if the page is "unlinked"?** A page with no
internal links is an orphan. Google can still find it through the sitemap,
but gives it little weight. A footer link costs nothing visually and fixes
that.

| | Index it | Noindex it |
|---|---|---|
| Search traffic | Catches the few agents who search phrases like "Indianapolis property management referral". Low volume, high value. | None |
| Credibility | Agents who get the email and then search "Red Door agent referral" find a real page. | The search finds nothing. |
| Competing with other pages | None. No other page on the site targets this intent. | — |
| Spam | Slightly more. Turnstile handles it, as it does on the other forms. | Slightly less |
| Competitors seeing the pitch | They can. The pitch is in the emails anyway. | Doesn't really hide it |

**Noindex is only right for campaign-specific pages.** The per-listing pages
in Step 2 (`/agent-analysis/{token}`) must be noindex:

- each one is a thin, single-address page;
- each one shows an agent's name.

Generated reports are already noindex (`src/middleware.ts`,
`[token].astro`).

---

## Step 2: pre-filled, branded rental-analysis link

### What exists today

- **`/rental-analysis`** is a 3-step form (`RentalAnalysisForm.astro`).
- **`POST /api/rental-analysis/submit`** does the work:
  1. checks Turnstile and geocodes the address with Mapbox;
  2. pulls RentEngine comps ($0.50 a call, 40 calls a day);
  3. blends in RentCast data and computes the estimate;
  4. stores a snapshot in D1;
  5. emails the owner and LeadSimple.
- **`/rental-analysis/{token}`** is the report (noindex), with a `/pdf`
  version.

The form doesn't read anything from the URL today.

### Q1: Can each email carry a unique link that opens the tool pre-filled?

**Yes.** Instantly maps any extra column in an uploaded lead list to a custom
variable, used as `{{columnName}}` in the email body, including inside a link
([Instantly: adding variables][instantly-vars]). The feed that builds the
Instantly list just needs one more column, for example `analysis_link`.

There are two ways to make that link.

**A. Put the listing details in the URL**
(`/agent-analysis?address=…&agent=…&brokerage=…`). Simplest, but not
recommended:

- Anyone can edit the URL to put any name and brokerage on a page that
  carries Red Door's branding.
- Agent names end up in analytics and server logs.

**B. Use a short opaque token (recommended)**, for example
`https://www.reddoorrents.com/agent-analysis/k7f3q9x2?utm_source=instantly&utm_campaign=…`.

- The listing feed is imported into a D1 table, `agent_campaign_listings`.
  It holds the token, agent name and email, brokerage, a logo key, the
  address, beds, baths, square footage, property type, days on market, a
  campaign ID and an expiry date.
- The same import script writes out the CSV, with the links, for uploading
  to Instantly.
- Tokens can be revoked or expired. Expired ones can reuse the existing
  `/rental-analysis/expired` page.

(A third option, signed URL parameters with no database, makes long, ugly
links and can't be revoked. D1 is already there.)

### Why nothing runs when the link is opened

Two reasons:

- **Link scanners.** Microsoft Safe Links, Mimecast and Proofpoint open every
  link in an inbound email. If loading the page ran the analysis, it would
  spend $0.50 RentEngine calls on emails nobody read.
- **The 40-call daily cap.** The cap rules out pre-generating reports for
  every listing in a campaign.

So the token page only shows a pre-filled confirmation screen:

1. **The page.** It reads "Rental analysis for 123 Main St, prepared for Jane
   Smith · F.C. Tucker". Beds, baths and square footage are filled in and
   editable. Below them are a Turnstile check and a "Run the analysis"
   button.
2. **The click.** The button runs the existing pipeline. Before that can
   happen, the core of `submit.ts` needs to come out into a shared
   `runAnalysis()` function, with an "agent mode" in validation: the
   requester is the agent, not the owner.
3. **The report.** It shows a branded band whenever the snapshot carries
   branding fields.

### The 40-call daily cap is the main technical blocker

- **The math:** 1,000 emails with 3% of recipients running an analysis is 30
  runs. Add the owner-side traffic, and a good campaign day hits 40.
- **Fix 1: ask RentEngine to raise the cap** for this use.
- **Fix 2: cache comps by address in D1** for about 7 days. Several agents
  will rarely hit the same listing, but it's cheap insurance.
- **Fix 3: queue overflow.** Past the cap, show "We'll email your analysis
  within one business day" and run the queued analyses the next day from a
  Cron Trigger. There's a Cron Worker already, `workers/rentcast-refresh`.

### Q2: Can the analysis show the agent's name and brokerage logo?

**Technically, yes, and it's simple:**

- A band on the confirmation page, the report and the PDF reads "Prepared
  for Jane Smith, F.C. Tucker Company · Powered by Red Door Property
  Management".
- Logos sit in `public/brokerages/{slug}.svg`.
- A `brokerages.ts` map matches the names in the feed to logo files.
  **Most of the work is that matching:** the same brokerage arrives as
  "F.C. Tucker Company", "F C Tucker Co Inc" or "Tucker". Any name that
  doesn't match falls back to plain text, with no logo.

**Blockers and risks:**

1. **Logo permission (the main one).** Brokerage logos are trademarks.
   National franchise brands (RE/MAX, Keller Williams, Coldwell Banker, eXp,
   Compass and others) publish brand rules that generally limit logo use to
   their own affiliates. A brokerage's logo on Red Door's page can read as a
   partnership. Recommendation:
   - Launch with the brokerage **name as plain text**. That's a factual
     statement and low-risk.
   - Add logos only for brokerages that agree. Local independents are the
     likely yeses.
   - Have Red Door's attorney look at the plan.
2. **Whose advertising is it?** The report's value to an agent is forwarding
   it to their seller. Agent-branded, it starts to look like the agent's own
   marketing, which brings in the agent's brokerage rules.
   - Keep the wording "Prepared for", never "Presented by".
   - Make Red Door the clearly identified licensed provider, with the
     license number already in the site footer.
   - Include this in the attorney review.
3. **Wrong names in the feed.** Agents change brokerages, and listing feeds
   lag behind. A wrong name or logo is embarrassing. Add a small "Not you?"
   link, and expire tokens after about 30 days.
4. **Owner-facing wording.** The report currently speaks to the owner ("your
   rental"). Agent-mode reports need a wording variant, such as "your
   client's home".
5. **Return-visit alerts.** The Zapier business-development alerts fire on
   report views. Decide whether views by agents should alert too, labeled as
   agent views.
6. **Whether the feed has the property details.** If the listing source only
   has the address and days on market, the agent fills in beds, baths and
   square footage on the confirmation page. That's three fields, which is
   fine, but confirm what the feed actually carries.
7. **Instantly link tracking.** It's not confirmed how Instantly's click
   tracking handles a link built from a variable. Send a test to a seed
   inbox and check that the final URL arrives intact. Turning off click
   tracking for this campaign also helps deliverability.

### Build steps, in order

1. Write a D1 migration:
   - `agent_campaign_listings` and `agent_referrals`;
   - branding and requester columns on `rental_analyses`.
2. Write the import script: listing feed CSV → D1, plus an Instantly CSV with
   `analysis_link`.
3. Pull `runAnalysis()` out of `submit.ts`, and add agent mode to validation
   and emails.
4. Build `/agent-analysis/[token]`: noindex, pre-filled, Turnstile, POST
   endpoint.
5. Add the branded band and agent wording to the report and the PDF, with the
   text-only fallback.
6. Build the brokerage name normalizer and logo library. Logos come later,
   brokerage by brokerage, once each agrees.
7. Add the comps cache and the over-cap queue (or get RentEngine to raise the
   cap).
8. LeadSimple: decide whether campaign leads get their own "Agent Campaign"
   source, separate from inbound "Realtor Referral". Recommended, so the
   campaign's return can be measured.
9. Do a test send through Instantly to a seed inbox, check the links, then
   launch.

Rough effort: 3–4 days for steps 1–7, assuming the feed has beds, baths and
square footage. That doesn't include the attorney review or RentEngine's
response.

---

## Related idea: rent-vs-sell for listings that aren't selling

`/rent-vs-sell` already exists (`src/pages/rent-vs-sell.astro`). It's a
calculator comparing 15 years of after-tax wealth from selling, keeping or
refinancing. As far as I can see in the code, it has no lead capture.

The gap is a page that speaks to the situation, not another tool.
Suggestion: a guide page, for example `/rent-instead-of-selling`, aimed at
searches like "house not selling, should I rent it" and "rent out my house
instead of selling Indianapolis". It would cover:

- when renting a listed home makes sense: carrying costs, days on market,
  holding on to a low mortgage rate;
- what preparing a listed home for renting involves;
- an embedded rental analysis form (the shared `RentalAnalysisForm`
  component);
- a link to the calculator.

It also gives the agent campaign a second link: "If it doesn't sell, here's
what renting it would look like."

**SEO notes:**

- Keep `/rent-vs-sell` as the tool and the new page as the guide, linking to
  each other, so they don't compete for the same searches.
- Check the blog for existing posts on this topic first. With 309 posts,
  there may already be one to strengthen and redirect instead of writing a
  new page.

## Open questions for the team

1. What is the listing data source behind Instantly? Does it include beds,
   baths, square footage and property type? Who runs the import?
2. Will Red Door's sales side commit, in writing, to sending referred clients
   back to their agent?
3. Is a text-only brokerage name OK at launch, with logos added only by
   permission?
4. Should campaign leads get a LeadSimple source of their own, separate from
   inbound referrals?
5. How many emails a week will the campaign send? That decides whether the
   40-call cap needs raising before launch.

[instantly-vars]: https://help.instantly.ai/en/articles/9215088-adding-variables
