// The signature check every /api/hub/* endpoint runs first. Only Red Door's
// internal Hub holds the shared secret (HUB_RENTAL_ANALYSIS_SECRET, a
// Cloudflare secret here and the same value on the Hub).
//
//   x-rds-timestamp: Unix seconds
//   x-rds-signature: hex HMAC-SHA256, keyed with the secret, over
//     `${timestamp}\n${METHOD}\n${path?query}\n${sha256hex(raw body)}`
//
// Every refusal is the same 401, so a caller can't tell which part was wrong.

const MIN_SECRET_LENGTH = 32;
const MAX_CLOCK_SKEW_SECONDS = 300;

export type HubAuthResult = { ok: true; rawBody: string } | { ok: false; response: Response };

/** JSON for a Hub response. Never cached: these can carry an address. */
export function hubJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Verifies the request and returns its raw body, which can only be read
 * once, so callers must parse this rather than request.json(). */
export async function authenticateHubRequest(
  request: Request,
  envRecord: Record<string, unknown>,
  now = Date.now()
): Promise<HubAuthResult> {
  const refused = (): HubAuthResult => ({ ok: false, response: hubJson(401, { error: 'Not authorized.' }) });

  // Trimmed because pasting into `wrangler secret put` on Windows can add a
  // trailing newline (see rebuild-webhook.ts).
  const configured = envRecord.HUB_RENTAL_ANALYSIS_SECRET;
  const secret = typeof configured === 'string' ? configured.trim() : '';
  if (secret.length < MIN_SECRET_LENGTH) {
    console.error('[hub] HUB_RENTAL_ANALYSIS_SECRET is missing or under 32 characters. Refusing all requests.');
    return refused();
  }

  const timestamp = request.headers.get('x-rds-timestamp') ?? '';
  const signature = request.headers.get('x-rds-signature') ?? '';
  if (!/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature)) return refused();
  if (Math.abs(now / 1000 - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) return refused();

  // Hash the exact bytes sent; decode only once the signature is good.
  const bodyBytes = await request.arrayBuffer();
  const url = new URL(request.url);
  const signed = [
    timestamp,
    request.method,
    url.pathname + url.search,
    toHex(await crypto.subtle.digest('SHA-256', bodyBytes)),
  ].join('\n');

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'verify',
  ]);
  const signatureBytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  // subtle.verify compares in constant time.
  const valid = await crypto.subtle.verify('HMAC', key, signatureBytes, encoder.encode(signed));
  return valid ? { ok: true, rawBody: new TextDecoder().decode(bodyBytes) } : refused();
}
