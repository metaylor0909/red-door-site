// Which ad or campaign a form submission came from, read from the page
// URL's UTM tags. src/scripts/chrome.js keeps the tags for the visit and
// adds them to any form marked data-campaign-form.

export interface Campaign {
  source: string;
  medium: string;
  campaign: string;
  /** Which ad in the campaign (utm_content). */
  content: string;
}

// The tags come from the URL, so anyone can put anything in them. Keep only
// plain tag characters: a newline or "Name:" would otherwise be read as a
// new field by LeadSimple's email parser.
function tag(raw: Record<string, string>, key: string): string {
  return (raw[key] ?? '').replace(/[^A-Za-z0-9._ -]/g, '').trim().slice(0, 80);
}

export function readCampaign(raw: Record<string, string>): Campaign | null {
  const source = tag(raw, 'utm_source');
  if (!source) return null;
  return {
    source,
    medium: tag(raw, 'utm_medium'),
    campaign: tag(raw, 'utm_campaign'),
    content: tag(raw, 'utm_content'),
  };
}

/** Our paid ChatGPT ads. ChatGPT tags the unpaid links in its answers
 * utm_source=chatgpt.com with no medium, so those don't match. */
export function isChatGptAd(campaign: Campaign | null): boolean {
  return campaign?.source.toLowerCase() === 'chatgpt' && campaign.medium.toLowerCase() === 'cpc';
}

export function describeCampaign(c: Campaign): string {
  const label = isChatGptAd(c) ? 'ChatGPT ad' : [c.source, c.medium].filter(Boolean).join(' / ');
  const details = [c.campaign && `campaign ${c.campaign}`, c.content && `ad ${c.content}`].filter(Boolean);
  return [label, ...details].join(', ');
}
