import { createHttpError, toErrorResponse } from "@/lib/api-error";
import { requireAdminSession } from "@/lib/admin";
import { handleAddCollaborator } from "@/lib/actions/collaborator";
import { isEmail } from "@/lib/forms-shared";
import { REPO_NAME, isDone, normalizeDomain, setUpNewClient } from "@/lib/new-client";

/**
 * Webstudio: "Nieuwe klant" (lib/new-client.ts). Only for ADMIN_EMAILS.
 * POST { name, repo, start: "startpakket" | "bestaand", domain?, clientEmail? }
 * Safe to send again: every step skips what is already done.
 */
export async function POST(request: Request) {
  try {
    await requireAdminSession();
    const body: any = await request.json().catch(() => null);
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
    const repo = typeof body?.repo === "string" ? body.repo.trim().toLowerCase() : "";
    const start = body?.start === "bestaand" ? "bestaand" : "startpakket";
    const domainInput = typeof body?.domain === "string" ? body.domain.trim() : "";
    const clientEmail = typeof body?.clientEmail === "string" ? body.clientEmail.trim().toLowerCase() : "";

    if (!name) throw createHttpError("Vul de naam van de klant in.", 400);
    if (!REPO_NAME.test(repo)) throw createHttpError("De korte naam mag alleen kleine letters, cijfers en streepjes hebben (max. 58).", 400);
    if (domainInput && !normalizeDomain(domainInput)) throw createHttpError("Dat is geen domein. Bijvoorbeeld: www.bakkerijjansen.nl", 400);
    if (clientEmail && !isEmail(clientEmail)) throw createHttpError("Dat is geen e-mailadres.", 400);

    const result = await setUpNewClient({ name, repo, start, domain: domainInput || null });

    // Invite the client last, once the site exists for the CMS.
    if (clientEmail) {
      const repoReady = result.steps.find((step) => step.id === "repo")?.state === "klaar";
      if (!repoReady) {
        result.steps.push({ id: "uitnodigen", title: `Klant uitnodigen (${clientEmail})`, state: "nodig", text: "Kan pas als de repo er is." });
      } else {
        const form = new FormData();
        form.set("owner", result.owner);
        form.set("repo", result.repo);
        form.set("emails", clientEmail);
        const invite: any = await handleAddCollaborator(null, form);
        const already = typeof invite?.error === "string" && /already invited|al uitgenodigd/i.test(invite.error);
        const failed = invite?.error && !already;
        const mailProblem = !failed && Array.isArray(invite?.errors) && invite.errors.some((text: string) => !/already invited|al uitgenodigd/i.test(text));
        result.steps.push({
          id: "uitnodigen",
          title: `Klant uitnodigen (${clientEmail})`,
          state: failed ? "fout" : mailProblem ? "nodig" : "klaar",
          text: failed
            ? String(invite.error)
            : mailProblem
              ? `Toegevoegd, maar de mail ging niet weg: ${invite.errors.join(" ")}`
              : already
                ? "Was al uitgenodigd."
                : "Uitgenodigd: de klant krijgt een mail. De klant mag alles bewerken; beperken kan bij Medewerkers.",
          link: { href: `/${result.owner}/${result.repo}/${encodeURIComponent(result.branch || "main")}/collaborators`, label: "Medewerkers" },
        });
        result.done = isDone(result.steps);
      }
    }

    return Response.json({ status: "success", data: result });
  } catch (error) {
    return toErrorResponse(error);
  }
}
