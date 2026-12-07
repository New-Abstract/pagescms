import { notFound } from "next/navigation";
import { MainRootLayout } from "../../main-root-layout";
import { DocumentTitle } from "@/components/document-title";
import { NewClientForm } from "@/components/new-client-form";
import { requireAdminSession } from "@/lib/admin";
import { getAgencyOrg } from "@/lib/new-client";

/** Webstudio: "Nieuwe klant", a new client site in a few minutes. Only for ADMIN_EMAILS. */
export default async function Page() {
  try {
    await requireAdminSession();
  } catch {
    notFound();
  }

  return (
    <MainRootLayout>
      <DocumentTitle title="Nieuwe klant" />
      <div className="max-w-screen-sm mx-auto p-4 md:p-6 space-y-6">
        <header className="space-y-1">
          <h1 className="font-semibold tracking-tight text-xl md:text-2xl">Nieuwe klant</h1>
          <p className="text-sm text-muted-foreground">Maakt de repo, het Cloudflare-project, de concept-branch en de adressen in één keer.</p>
        </header>
        <NewClientForm org={getAgencyOrg()} />
      </div>
    </MainRootLayout>
  );
}
