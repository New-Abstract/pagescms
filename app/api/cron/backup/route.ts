import { toErrorResponse } from "@/lib/api-error";
import { isCronRequest } from "@/lib/monthly-report";
import { runBackup } from "@/lib/backup";
import { runRetention } from "@/lib/retention";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Webstudio: nightly database backup to Cloudflare R2 (lib/backup.ts).
 * Called by the Cloudflare Cron in custom-worker.js with the same secret key
 * as the monthly report. Anyone else gets "not found".
 *
 * After the backup, the same nightly call removes old form messages (12
 * months) and log lines (24 months), see lib/retention.ts. That clean-up also
 * runs when backups are still off, and a failed backup does not stop it.
 */
export async function GET(request: Request) {
  if (!isCronRequest(request)) return new Response("Not found", { status: 404 });
  let backup: Awaited<ReturnType<typeof runBackup>> | undefined;
  let backupError: unknown;
  try {
    backup = await runBackup();
    console.log("Back-up", JSON.stringify(backup));
  } catch (error) {
    backupError = error;
    console.error("Back-up mislukt", error);
  }

  try {
    const retention = await runRetention();
    if (retention.messagesRemoved || retention.logRemoved) console.log("Opruimen", JSON.stringify(retention));
    if (backupError) return toErrorResponse(backupError);
    return Response.json({ status: "success", data: { ...backup, retention } });
  } catch (error) {
    console.error("Opruimen mislukt", error);
    return toErrorResponse(backupError ?? error);
  }
}
