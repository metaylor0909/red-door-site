// Renders a saved report as a PDF. Shared by the public download
// (/rental-analysis/{token}/pdf) and the Hub's (/api/hub/rental-analysis/
// {reportId}/pdf), which each decide who may have it first.
//
// Cloudflare Browser Rendering (the BROWSER binding, wrangler.toml) opens
// the report's print layout (/rental-analysis/{token}?print=1, which never
// counts as an owner visit) and saves it as a Letter-size PDF. Reports are
// frozen snapshots, so the result is cached for a day and repeat downloads
// skip the render.

/** Report links stop working after six months (/privacy-policy). */
export const REPORT_LINK_DAYS = 183;
// Part of the cache key: bump it whenever the print layout changes, or
// downloads keep getting the old cached PDF for up to a day.
const PDF_LAYOUT_VERSION = '4';
export const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface BrowserBinding {
  quickAction(action: 'pdf', options: Record<string, unknown>): Promise<Response>;
}

export function isReportExpired(createdAt: string): boolean {
  return Date.now() - Date.parse(createdAt) > REPORT_LINK_DAYS * 86_400_000;
}

function fileNameFor(address: string): string {
  const safe = address.replace(/[^A-Za-z0-9 .,#-]/g, '').replace(/\s+/g, ' ').trim();
  return `Rental Analysis - ${safe || 'Red Door'}.pdf`;
}

export async function renderReportPdf(options: {
  token: string;
  propertyAddress: string;
  /** The site's own origin, which the browser opens the report on. */
  origin: string;
  envRecord: Record<string, unknown>;
  logPrefix: string;
}): Promise<Response> {
  const { token, propertyAddress, origin, envRecord, logPrefix } = options;

  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(`${origin}/rental-analysis/${token}/pdf?layout=${PDF_LAYOUT_VERSION}`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const browser = envRecord.BROWSER as BrowserBinding | undefined;
  if (!browser) {
    console.error(`[${logPrefix}] BROWSER binding is not configured.`);
    return new Response('PDF download is temporarily unavailable.', { status: 503 });
  }

  let rendered: Response;
  try {
    rendered = await browser.quickAction('pdf', {
      url: `${origin}/rental-analysis/${token}?print=1`,
      gotoOptions: { waitUntil: 'networkidle0', timeout: 30000 },
      // Keep PDF renders out of Google Analytics.
      rejectRequestPattern: ['/googletagmanager\\.com/', '/google-analytics\\.com/', '/analytics\\.google\\.com/'],
      viewport: { width: 1100, height: 1400 },
      pdfOptions: {
        format: 'letter',
        printBackground: true,
        // Letter minus margins is ~720 CSS px, narrow enough to trigger the
        // report's phone layout. Rendering at 0.72 gives a ~1000px page, so
        // the PDF gets the desktop layout (side-by-side photo/map, 3-up tiles).
        scale: 0.72,
        margin: { top: '0.5in', right: '0.5in', bottom: '0.65in', left: '0.5in' },
        displayHeaderFooter: true,
        headerTemplate: '<div></div>',
        footerTemplate:
          '<div style="width:100%;font-size:8px;color:#717073;text-align:center;font-family:Arial,sans-serif;">' +
          'Red Door Property Management &middot; 317.660.1626 &middot; Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
      },
    });
  } catch (err) {
    console.error(`[${logPrefix}] Render failed:`, err);
    return new Response('We could not create the PDF right now. Please try again in a moment.', { status: 502 });
  }
  if (!rendered.ok) {
    console.error(`[${logPrefix}] Render returned ${rendered.status}: ${await rendered.text().catch(() => '')}`);
    return new Response('We could not create the PDF right now. Please try again in a moment.', { status: 502 });
  }

  const response = new Response(await rendered.arrayBuffer(), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileNameFor(propertyAddress)}"`,
      'Cache-Control': 'private, max-age=86400',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
  // The Cache API needs a shared-cacheable copy; the user still gets the
  // private response above.
  const toCache = new Response(response.clone().body, response);
  toCache.headers.set('Cache-Control', 'public, max-age=86400');
  await cache.put(cacheKey, toCache);
  return response;
}
