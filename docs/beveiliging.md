# Beveiliging (Webstudio)

Wat het beheerscherm zelf regelt, en wat je moet weten als je iets aanpast.

## Inlogcodes per e-mail
- Alleen bekende mensen krijgen een code: bestaande accounts, mensen met een
  open uitnodiging of een plek als medewerker, en adressen in de variabele
  `SIGNIN_ALLOWED_EMAILS` (optioneel, komma's ertussen, `@newabstract.nl`
  laat een heel domein toe). Onbekenden zien hetzelfde scherm ("kijk in je
  mail"), maar er gaat geen mail weg.
- Maximaal 5 codes per adres en 20 per IP-adres per uur (tabel `otp_send`,
  rijen worden na een dag opgeruimd). Dit werkt ook op Cloudflare Workers,
  waar de ingebouwde rem van Better Auth niet betrouwbaar is.
- Logregels: `[auth] sign-in code not sent: unknown address` of `too many requests`.

## GitHub-sleutels in de database
- Better Auth bewaart de GitHub-inlogsleutels versleuteld met
  `BETTER_AUTH_SECRET` (`account.encryptOAuthTokens`). Oude onversleutelde
  sleutels werken door en worden bij de volgende login versleuteld.
- Code die zelf de tabel `account` leest, moet `getGithubAccount()` of
  `decryptToken()` uit `lib/github-account.ts` gebruiken.
- Verander je `BETTER_AUTH_SECRET`, dan moet iedereen opnieuw inloggen (dat
  gebeurt sowieso) en wordt de GitHub-koppeling bij die login opnieuw gemaakt.

## Klanten
- Klanten (zonder GitHub) kunnen geen branches maken en geen GitHub Actions
  starten, ook niet via de achterkant (403).
- Toegang per site en per onderdeel wordt op de server gecontroleerd.

## Database
- Alle tabellen hebben Row Level Security aan (migratie 0022). Een nieuwe
  tabel? Zet RLS aan in dezelfde migratie; de Rooktest controleert dit.

## Bewaartermijnen (AVG)
- Elke nacht (02:30 UTC, samen met de back-up) worden oude gegevens
  verwijderd (lib/retention.ts):
  - Berichten van formulieren: na 12 maanden.
  - Logboek: na 24 maanden.
  - Nieuwsbriefaanmeldingen blijven staan tot de klant ze weghaalt.
- Dit draait ook als de back-up nog uit staat. Back-ups zelf verlopen na
  30 dagen, dus verwijderde gegevens zijn daarna ook uit de back-ups weg.
- Kost niets extra: het is dezelfde nachtelijke Cron, met twee kleine
  verwijderopdrachten in de database.

## Onderdelen
- Dependabot opent maandelijks één gebundelde update-PR. Alleen mergen als de
  Rooktest groen is.
