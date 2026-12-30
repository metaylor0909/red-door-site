# ChatGPT ads: copy, links and setup

Images are 1200 x 1200 JPGs in this folder, cropped from the homepage hero
(team storefront photo). `photo-only.jpg` is a no-text spare that works with
any of the three.

OpenAI's limits: titles up to 50 characters (16-24 recommended), body up to
100 (32-48 recommended). Square PNG or JPG, no larger than 1200 x 1200.

## Ad 1: Free rental analysis

- Image: `ad-1-free-rental-analysis.jpg`
- Title: `Free Rental Analysis`
- Body: `See what your Indianapolis home could rent for.`
- Link: `https://www.reddoorrents.com/rental-analysis?utm_source=chatgpt&utm_medium=cpc&utm_campaign=owner-leads&utm_content=free-rental-analysis`
- Context hints:
  - `Estimating how much a house in Indianapolis would rent for`
  - `Deciding whether to rent out or sell a home in the Indianapolis area`
  - `Setting the right monthly rent for a rental home in Central Indiana`

## Ad 2: 9% management

- Image: `ad-2-nine-percent.jpg`
- Title: `9% Property Management`
- Body: `Indianapolis. No management fee while vacant.`
- Link: `https://www.reddoorrents.com/pricing?utm_source=chatgpt&utm_medium=cpc&utm_campaign=owner-leads&utm_content=nine-percent`
- Context hints:
  - `What property managers charge in Indianapolis`
  - `Comparing property management fees for a single-family rental in Indianapolis`
  - `Whether hiring a property manager is worth the cost for a rental home owner`

## Ad 3: 90-day guarantee

- Image: `ad-3-money-back.jpg`
- Title: `90-Day Money-Back Guarantee`
- Body: `Not happy? We refund your management fees.`
- Link: `https://www.reddoorrents.com/indianapolis-property-management?utm_source=chatgpt&utm_medium=cpc&utm_campaign=owner-leads&utm_content=money-back`
- Context hints:
  - `Choosing a property management company in Indianapolis`
  - `Switching property managers for a rental home in the Indianapolis area`
  - `Full-service management for an out-of-state owner of an Indianapolis rental`

## In Ads Manager

1. One campaign, limited to the Indianapolis area if location targeting
   offers it. Context hints can't restrict location.
2. Three ad groups, one per ad, since each has its own hints and page.
3. Turn off creative enhancements (Manage settings). They're on by default
   and can rewrite the copy or send clicks to another page, which could lose
   the tracking tags or land on a rental listing.
4. Don't link to a homes-for-rent page. OpenAI bans ads for individual
   rentals, including when the landing page shows specific listings.

## How leads show up in LeadSimple

The site reads the link's tags, keeps them while the visitor browses in that
tab, and sends them with the rental analysis form. Comments then say:
`Came from: ChatGPT ad, campaign owner-leads, ad nine-percent.`

LeadSimple sets a lead's Source from the address the lead is emailed to, so
the Source only reads "ChatGPT Ads" once that source exists:

1. LeadSimple > Settings > Sources > Add Source, named `ChatGPT Ads`.
2. Next > Configure Auto-Import, and copy the inbound address.
3. Put it in `LEADSIMPLE_CHATGPT_ADS_ADDRESS` in
   `src/lib/rental-analysis/emails.ts`.

Until then the leads keep the source "Red Door Rental Analysis Tool", with
the ad named in Comments.

Not tracked to an ad: phone calls, Calendly bookings, and people who come
back later in a new tab. Contact form messages name the ad in the
notification email, but keep their usual LeadSimple source.
