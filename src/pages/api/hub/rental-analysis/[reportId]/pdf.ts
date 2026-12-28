// GET /api/hub/rental-analysis/{reportId}/pdf: a Hub report as a PDF, which
// the Hub attaches to the owner's renewal email. Only for reports the Hub
// ran (requested_by = 'hub'); a public report's token is a 404 here.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { authenticateHubRequest, hubJson } from '../../../../../lib/hub/auth';
import { TOKEN_PATTERN, isReportExpired, renderReportPdf } from '../../../../../lib/rental-analysis/report-pdf';

export const prerender = false;

export const GET: APIRoute = async ({ request, params, url }) => {
  const envRecord = env as unknown as Record<string, unknown>;
  const auth = await authenticateHubRequest(request, envRecord);
  if (!auth.ok) return auth.response;

  const reportId = params.reportId ?? '';
  const row = TOKEN_PATTERN.test(reportId)
    ? await env.DB.prepare(
        `SELECT created_at, property_address FROM rental_analyses WHERE token = ? AND requested_by = 'hub'`
      )
        .bind(reportId)
        .first<{ created_at: string; property_address: string }>()
    : null;
  if (!row || isReportExpired(row.created_at)) return hubJson(404, { error: 'No Hub report with that ID.' });

  const pdf = await renderReportPdf({
    token: reportId,
    propertyAddress: row.property_address,
    origin: url.origin,
    envRecord,
    logPrefix: 'hub/rental-analysis/pdf',
  });
  if (!pdf.ok) return hubJson(pdf.status, { error: await pdf.text() });

  const response = new Response(pdf.body, pdf);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};
