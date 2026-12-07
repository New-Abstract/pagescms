"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, Copy, ExternalLink, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireApiSuccess } from "@/lib/api-client";
import type { NewClientResult, StepState } from "@/lib/new-client";
import { cn } from "@/lib/utils";

/**
 * Webstudio: "Nieuwe klant" form on /klanten/nieuw. Only Jorrit sees it.
 * One button sets up repo, Cloudflare, concept branch and addresses; when a
 * step needs something only Jorrit can do, it says what and "Verder" goes on.
 */

const slug = (name: string) => name
  .normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/&/g, " en ").replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "").slice(0, 58).replace(/-+$/g, "");

const stateIcon: Record<StepState, React.ReactNode> = {
  klaar: <CheckCircle2 className="size-5 text-emerald-500 shrink-0" />,
  nodig: <Circle className="size-5 text-amber-500 shrink-0" />,
  fout: <XCircle className="size-5 text-red-500 shrink-0" />,
};

export function NewClientForm({ org }: { org: string }) {
  const [name, setName] = useState("");
  const [repo, setRepo] = useState("");
  const [repoTouched, setRepoTouched] = useState(false);
  const [start, setStart] = useState<"startpakket" | "bestaand">("startpakket");
  const [domain, setDomain] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<NewClientResult | null>(null);

  const repoName = repoTouched ? repo : slug(name);

  const run = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/agency/new-client", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, repo: repoName, start, domain, clientEmail }),
      });
      const payload = await requireApiSuccess<{ data: NewClientResult }>(response, "Het lukte niet");
      setResult(payload.data);
      if (payload.data.done) toast.success("Klaar. De site bouwt nu (een paar minuten).");
    } catch (error: any) {
      toast.error(error?.message || "Het lukte niet");
    } finally {
      setBusy(false);
    }
  };

  const claudeTask = result
    ? `Bouw het Figma-ontwerp [link] voor ${name} in de repo ${result.owner}/${result.repo} volgens /mnt/project-files/webstudio/BOUWINSTRUCTIES.md. `
      + `De repo heeft al het startpakket, de branch concept en het juiste voorbeeldadres${result.previewUrl ? ` (${result.previewUrl})` : ""}. `
      + "Werk op een eigen branch en open een PR naar main; zet daarna dezelfde wijzigingen ook op concept."
    : "";

  return (
    <div className="space-y-6">
      <form
        className="rounded-xl border bg-card p-4 md:p-6 space-y-5"
        onSubmit={(event) => { event.preventDefault(); run(); }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="nk-name">Naam van de klant</Label>
          <Input id="nk-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Bijvoorbeeld: Bakkerij Jansen" required autoFocus disabled={busy} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="nk-repo">Korte naam</Label>
          <Input
            id="nk-repo"
            value={repoName}
            onChange={(event) => { setRepoTouched(true); setRepo(event.target.value.toLowerCase()); }}
            placeholder="bakkerij-jansen"
            pattern="[a-z0-9]([a-z0-9-]{0,56}[a-z0-9])?"
            required
            disabled={busy}
          />
          <p className="text-xs text-muted-foreground">
            Wordt de repo <span className="font-mono">{org}/{repoName || "..."}</span> en het adres <span className="font-mono">{repoName || "..."}.pages.dev</span> (Cloudflare kan er iets achter zetten).
          </p>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium mb-1">Waar begin je mee?</legend>
          {([
            ["startpakket", "Nieuw startpakket", "Maakt een nieuwe repo met het startpakket. Daarna bouwt Claude het ontwerp erin."],
            ["bestaand", "Bestaande repo", "Claude heeft de site al gebouwd in een repo met deze korte naam."],
          ] as const).map(([value, label, help]) => (
            <label key={value} className={cn("flex gap-3 rounded-lg border p-3 cursor-pointer", start === value && "border-primary bg-primary/5")}>
              <input type="radio" name="start" value={value} checked={start === value} onChange={() => setStart(value)} disabled={busy} className="mt-1" />
              <span>
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs text-muted-foreground">{help}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="space-y-1.5">
          <Label htmlFor="nk-domain">Eigen domein <span className="text-muted-foreground font-normal">(mag later)</span></Label>
          <Input id="nk-domain" value={domain} onChange={(event) => setDomain(event.target.value)} placeholder="www.bakkerijjansen.nl" disabled={busy} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="nk-email">E-mail van de klant <span className="text-muted-foreground font-normal">(mag later; nodig de klant pas uit als de site af is)</span></Label>
          <Input id="nk-email" type="email" value={clientEmail} onChange={(event) => setClientEmail(event.target.value)} placeholder="info@bakkerijjansen.nl" disabled={busy} />
        </div>

        <div className="flex gap-2">
          <Button type="submit" disabled={busy || !name.trim() || !repoName}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {busy ? "Bezig..." : result ? "Verder" : "Klant aanmaken"}
          </Button>
          <Button asChild variant="ghost"><Link href="/klanten">Terug</Link></Button>
        </div>
      </form>

      {result && (
        <section className="rounded-xl border bg-card p-4 md:p-6 space-y-4" aria-live="polite">
          <h2 className="font-semibold">{result.done ? "Klaar" : "Bijna klaar"}</h2>
          <ol className="space-y-3">
            {result.steps.map((step) => (
              <li key={step.id} className="flex gap-3">
                {stateIcon[step.state]}
                <div className="min-w-0 space-y-0.5">
                  <div className="text-sm font-medium">{step.title}</div>
                  <p className="text-sm text-muted-foreground break-words">{step.text}</p>
                  {step.link && (
                    <a href={step.link.href} target={step.link.href.startsWith("/") ? undefined : "_blank"} rel="noopener" className="text-sm text-primary hover:underline inline-flex items-center gap-1">
                      {step.link.label}
                      {!step.link.href.startsWith("/") && <ExternalLink className="size-3" />}
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {!result.done && (
            <p className="text-sm">Regel wat geel of rood is en klik op <strong>Verder</strong>. Wat al klaar is, wordt overgeslagen.</p>
          )}
          {result.done && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm"><Link href={`/${result.owner}/${result.repo}`}>Site openen in het beheerscherm</Link></Button>
                {result.siteUrl && <Button asChild size="sm" variant="outline"><a href={result.siteUrl} target="_blank" rel="noopener">Website bekijken</a></Button>}
              </div>
              {start === "startpakket" && (
                <div className="rounded-lg bg-muted p-3 space-y-2">
                  <p className="text-sm font-medium">Opdracht voor Claude (vul de Figma-link in)</p>
                  <p className="text-xs font-mono break-words">{claudeTask}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => { await navigator.clipboard.writeText(claudeTask); toast.success("Gekopieerd"); }}
                  >
                    <Copy className="size-4" />Kopiëren
                  </Button>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
