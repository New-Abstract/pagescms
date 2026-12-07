import { and, lt, ne } from "drizzle-orm";
import { db } from "@/db";
import { activityLogTable, formSubmissionTable } from "@/db/schema";
import { NEWSLETTER_FORM } from "@/lib/forms-shared";

/**
 * Webstudio: automatic clean-up of old personal data, as promised in the
 * privacy texts (bijlage A of the verwerkersovereenkomst):
 * - form messages (Berichten) older than 12 months
 * - log lines (Logboek) older than 24 months
 *
 * Newsletter sign-ups are NOT removed: they stay until the person signs off
 * or the client removes them.
 *
 * Runs every night with the backup cron (custom-worker.js, 02:30 UTC). It is
 * two small DELETEs on indexed columns, so it costs next to nothing and stays
 * well inside the included Workers Paid limits (one cron call per night,
 * which already existed).
 */

export const MESSAGES_KEEP_MONTHS = 12;
export const LOG_KEEP_MONTHS = 24;

const monthsAgo = (months: number, now: Date) => {
  const date = new Date(now);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
};

export const runRetention = async (now = new Date()) => {
  const messagesBefore = monthsAgo(MESSAGES_KEEP_MONTHS, now);
  const logBefore = monthsAgo(LOG_KEEP_MONTHS, now);

  const messages = await db.delete(formSubmissionTable)
    .where(and(
      lt(formSubmissionTable.createdAt, messagesBefore),
      ne(formSubmissionTable.form, NEWSLETTER_FORM),
    ))
    .returning({ id: formSubmissionTable.id });

  const log = await db.delete(activityLogTable)
    .where(lt(activityLogTable.createdAt, logBefore))
    .returning({ id: activityLogTable.id });

  return {
    messagesRemoved: messages.length,
    logRemoved: log.length,
    messagesBefore: messagesBefore.toISOString(),
    logBefore: logBefore.toISOString(),
  };
};
