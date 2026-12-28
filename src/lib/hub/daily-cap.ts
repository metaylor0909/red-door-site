// The Hub's own daily limit. RentEngine allows 40 analyses in 24 hours
// across every form, so capping the Hub keeps it from using up the public
// form's share. See db/migrations/0008_hub_rental_analysis.sql.

export const HUB_DAILY_ANALYSIS_LIMIT = 15;

/** The calendar day in Indianapolis, e.g. "2026-12-28". */
export function hubCapDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Indiana/Indianapolis',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Takes one of the day's analyses. False when none are left. One
 * statement, so requests arriving together can't both take the last one. */
export async function takeHubAnalysis(db: D1Database, day: string): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO hub_analysis_daily_calls (day, call_count) VALUES (?, 1)
       ON CONFLICT (day) DO UPDATE SET call_count = call_count + 1 WHERE call_count < ?
       RETURNING call_count`
    )
    .bind(day, HUB_DAILY_ANALYSIS_LIMIT)
    .first<{ call_count: number }>();
  return row != null;
}

/** Gives one back when the address couldn't be found, since RentEngine was
 * never called. */
export async function returnHubAnalysis(db: D1Database, day: string): Promise<void> {
  await db
    .prepare('UPDATE hub_analysis_daily_calls SET call_count = call_count - 1 WHERE day = ? AND call_count > 0')
    .bind(day)
    .run();
}
