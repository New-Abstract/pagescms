# Nieuwe klant: een klantsite in een paar minuten koppelen

In het beheerscherm: **Klanten → Nieuwe klant** (alleen voor `ADMIN_EMAILS`).
Je vult de naam van de klant in, kiest waar je mee begint en klikt op **Klant aanmaken**.

## Wat het beheerscherm dan zelf doet

| Stap | Vroeger met de hand | Nu |
|---|---|---|
| Repo in de organisatie New-Abstract, privé | GitHub → New repository | Automatisch (bij "Nieuw startpakket") |
| Startpakket erin zetten | Bestanden kopiëren | Automatisch, uit `public/kit/startpakket` + `public/kit/v1` |
| Repo toevoegen aan de koppeling van het beheerscherm | GitHub → Installations → Configure | Niet nodig: een repo die het beheerscherm zelf maakt, valt er meteen onder (anders zegt de stap wat je moet doen) |
| Cloudflare Pages-project (build `npm run build`, map `dist`) | Workers & Pages → Create → Pages | Automatisch |
| Preview branches: All non-production branches | Settings → Builds → Branch control | Automatisch (ook gerepareerd bij een project dat je met de hand maakte) |
| Branch `concept` | GitHub → New branch | Automatisch |
| `repository` in package.json, `preview:` in .pages.yml, websiteadres | Met de hand invullen | Automatisch, op `main` en `concept` |
| Webadres bij Klanten en op de GitHub-repo | Met de hand | Automatisch |
| Eigen domein toevoegen aan het Pages-project | Custom domains → Set up a domain | Automatisch (DNS bij de domeinbeheerder blijft handwerk) |
| Klant uitnodigen | Medewerkers → Uitnodigen | Automatisch als je een e-mailadres invult |

Elke stap kijkt eerst wat er al is. Klik je nog een keer (**Verder**), dan gaat hij verder waar hij stopte en verandert hij niets wat al goed staat.

Veiligheid: het startpakket wordt alleen in een **nieuwe of lege** repo gezet (alleen README/.gitignore/LICENSE). Een repo zonder `.pages.yml` wordt verder niet aangeraakt: geen concept-branch, geen Cloudflare-project.

## Twee manieren om te beginnen

1. **Nieuw startpakket** (aangeraden): eerst Nieuwe klant, daarna bouwt Claude het Figma-ontwerp in de repo. Het formulier geeft aan het eind een opdracht voor Claude om te kopiëren.
2. **Bestaande repo**: Claude heeft de site al gebouwd in New-Abstract. Het beheerscherm vult dan alleen de adressen in (vervangt `VOORBEELD-ADRES` en `NAAM-VAN-DE-REPO`) en doet de rest. Staat de repo nog niet in de koppeling van het beheerscherm, dan krijg je een knop naar de juiste GitHub-pagina.

## Eenmalig instellen (Jorrit)

1. **Cloudflare API-token** (zonder dit doet het alles behalve het Cloudflare-project):
   - dash.cloudflare.com → rechtsboven profiel → **API Tokens → Create Token → Create Custom Token**.
   - Naam: `beheerscherm nieuwe klant`. Permissions: **Account → Cloudflare Pages → Edit**. Account Resources: alleen het account van New Abstract. Geen andere rechten.
   - In Workers & Pages → **beheerscherm → Settings → Variables and Secrets**:
     - `CLOUDFLARE_API_TOKEN` = het token, type **Secret**
     - `CLOUDFLARE_ACCOUNT_ID` = het account-ID (staat rechts op de overzichtspagina van het account), type Text
   - `keep_vars` staat aan in wrangler.jsonc, dus een deploy haalt ze niet weg.
2. **Cloudflare mag de repo's lezen**: github.com/organizations/New-Abstract/settings/installations → **Cloudflare Workers and Pages → Configure** → zet op **All repositories** (Cloudflare bouwt alleen repo's waar een project voor is). Wil je dat niet, voeg dan per klant de repo daar toe; de stap Cloudflare zegt het als het nodig is.
3. **Rechten van de koppeling van het beheerscherm**: de GitHub App moet **Administration: Read and write** hebben (staat in het manifest van `/setup`). Ontbreekt het, dan zegt de stap GitHub-repo dat.

Optioneel: `NEW_CLIENT_ORG` (standaard `New-Abstract`).

## Wat altijd handwerk blijft

- Het ontwerp in Figma, en Claude de site laten bouwen (BOUWINSTRUCTIES.md).
- Aanvinken wat de klant mag bewerken als dat niet "alles" is (Medewerkers).
- DNS bij de domeinbeheerder van de klant (CNAME `www` → `<project>.pages.dev`, of de nameservers naar Cloudflare).
- Zelf een testbericht via het contactformulier sturen en kijken of het bij Berichten staat.

## Kosten

Per klik een paar tientallen API-aanroepen naar GitHub en Cloudflare; geen Cron, geen opslag. Valt ruim binnen Workers Paid ($5). Pages-builds tellen niet mee voor Workers.

## Het startpakket bijwerken

`public/kit/startpakket/` + `bestanden.json` (welk bestand waar in de repo komt). De vaste kit-bestanden komen uit `public/kit/v1/`, zodat er maar één kopie is. Dotfiles heten hier zonder punt (`pages.yml`, `gitignore.txt`, `public/headers.txt`), zodat het beheerscherm ze zeker als gewone bestanden serveert. Pas ook de kopie in de projectbestanden (`webstudio/startpakket`) mee aan.
