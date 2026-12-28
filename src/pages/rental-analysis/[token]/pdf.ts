// GET /rental-analysis/{token}/pdf — the report as a downloadable PDF. Same
// 6-month link expiry as the report page itself. The rendering is in
// lib/rental-analysis/report-pdf.ts, shared with the Hub's endpoint.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { TOKEN_PATTERN, isReportExpired, renderReportPdf } from '../../../lib/rental-analysis/report-pdf';

export const prerender = false;

export const GET: APIRoute = async ({ params, url, redirect }) => {
  const token = params.token ?? '';
  if (!TOKEN_PATTERN.test(token)) return new Response('Not found', { status: 404 });

  const row = await env.DB.prepare('SELECT created_at, property_address FROM rental_analyses WHERE token = ?')
    .bind(token)
    .first<{ created_at: string; property_address: string }>();
  if (!row) return new Response('Not found', { status: 404 });
  if (isReportExpired(row.created_at)) return redirect('/rental-analysis/expired', 302);

  return renderReportPdf({
    token,
    propertyAddress: row.property_address,
    origin: url.origin,
    envRecord: env as unknown as Record<string, unknown>,
    logPrefix: 'rental-analysis/pdf',
  });
};
