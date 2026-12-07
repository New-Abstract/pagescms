/* Webstudio smoke test: the everyday client tasks, start to finish.
 *
 * Runs against a CMS started with the fake GitHub (github-mock.cjs) and a
 * client seeded by seed.mjs. See README.md in this folder. Exits with 1 when
 * something a client relies on is broken, so a pull request turns red.
 */
const fs = require("fs");
const path = require("path");
const { chromium, devices } = require("playwright");

const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3000";
const SITE = process.env.SMOKE_SITE_DIR;
const SITE_PATH = `/${process.env.SMOKE_OWNER || "webstudio"}/${process.env.SMOKE_REPO || "testsite"}/main`;
const COOKIE = fs.readFileSync(process.env.SMOKE_COOKIE_FILE, "utf8").trim();
const SHOTS = process.env.SMOKE_SCREENSHOTS || "";
const TIMEOUT = 120_000;

const results = [];
const step = async (name, fn) => {
  const started = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`  ✗ ${name}\n    ${String(error?.message || error).split("\n").slice(0, 6).join("\n    ")}`);
  }
};
const expect = (condition, message) => { if (!condition) throw new Error(message); };
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const crypto = require("crypto");
const API = `${BASE}/api${SITE_PATH}`;
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(SITE, file), "utf8"));
// The sha GitHub gives a file (what the fake GitHub checks on saving).
const shaOf = (file) => {
  const buffer = fs.readFileSync(path.join(SITE, file));
  return crypto.createHash("sha1").update(`blob ${buffer.length}\0`).update(buffer).digest("hex");
};
// A request as a handy client would make it by hand, around the screen.
const api = (method, url, body) => fetch(`${API}${url}`, {
  method,
  headers: { "content-type": "application/json", cookie: `better-auth.session_token=${encodeURIComponent(COOKIE)}` },
  body: body ? JSON.stringify(body) : undefined,
});
const saveFile = (file, body) => api("POST", `/files/${encodeURIComponent(file)}`, { type: "content", ...body });
const readHome = () => JSON.parse(fs.readFileSync(path.join(SITE, "content/home.json"), "utf8"));

const newContext = async (browser, options) => {
  const context = await browser.newContext({ ...options, locale: "nl-NL" });
  // The first-time tour ("rondleiding") is tested by hand; here it would cover the buttons.
  await context.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (/rondleiding|tour/i.test(String(key))) return original.call(this, key) ?? "1";
      return original.call(this, key);
    };
  });
  await context.addCookies([{ name: "better-auth.session_token", value: encodeURIComponent(COOKIE), domain: new URL(BASE).hostname, path: "/" }]);
  return context;
};

(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const pageErrors = [];

  console.log("Computer");
  const desktop = await newContext(browser, { viewport: { width: 1400, height: 900 } });
  const page = await desktop.newPage();
  page.setDefaultTimeout(TIMEOUT);
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await step("Startscherm opent, zonder GitHub of Pages CMS", async () => {
    await page.goto(`${BASE}${SITE_PATH}/start`, { timeout: TIMEOUT });
    await page.getByText("Wat wil je vandaag aanpassen?").waitFor();
    const text = await page.locator("body").innerText();
    expect(!/github/i.test(text), "Het woord GitHub staat op het scherm van de klant.");
    expect(!/pages ?cms/i.test(text), "Het woord Pages CMS staat op het scherm van de klant.");
    await shot(page, "1-start");
  });

  await step("Tekst aanpassen en opslaan komt in het bestand", async () => {
    const nieuw = `Smoke test ${Date.now()}`;
    await page.goto(`${BASE}${SITE_PATH}/file/home`, { timeout: TIMEOUT });
    // "Google en delen" is one closed row since the calmer edit panel; open it first.
    await page.getByRole("button", { name: "Google en delen" }).first().click();
    const field = page.locator('[data-field="seo.titel"] input').first();
    await field.waitFor();
    await field.fill(nieuw);
    await page.getByRole("button", { name: "Opslaan", exact: true }).first().click();
    // On the live version the CMS first shows what changes ("Weet je het zeker?").
    const confirm = page.getByRole("button", { name: /Ja, zet live/ });
    if (await confirm.isVisible({ timeout: 5000 }).catch(() => false)) await confirm.click();
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && readHome()?.seo?.titel !== nieuw) await page.waitForTimeout(500);
    expect(readHome()?.seo?.titel === nieuw, `content/home.json heeft niet de nieuwe titel (staat: ${readHome()?.seo?.titel}).`);
    await shot(page, "2-opgeslagen");
  });

  await step("Foto die nog gebruikt wordt: waarschuwing voor verwijderen", async () => {
    await page.goto(`${BASE}${SITE_PATH}/media/default`, { timeout: TIMEOUT });
    await page.getByText("bloem.jpg", { exact: true }).waitFor();
    await page.getByText("bloem.jpg", { exact: true }).locator("xpath=ancestor::*[.//button][1]").getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Verwijderen" }).click();
    await page.getByText("Deze foto staat nog op je website:").waitFor({ timeout: 30_000 });
    const dialog = await page.getByRole("alertdialog").innerText();
    expect(/Website: teksten en foto's/.test(dialog), `De waarschuwing noemt de pagina niet: ${dialog}`);
    await shot(page, "3-foto-in-gebruik");
    await page.getByRole("button", { name: "Annuleren" }).click();
    expect(fs.existsSync(path.join(SITE, "public/img/bloem.jpg")), "bloem.jpg is toch verwijderd.");
  });

  await step("Foto die niet gebruikt wordt: gewoon verwijderen", async () => {
    await page.getByText("los.jpg", { exact: true }).locator("xpath=ancestor::*[.//button][1]").getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Verwijderen" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    await page.waitForFunction(() => !document.body.innerText.includes("Even kijken of deze foto"), null, { timeout: 30_000 });
    expect(!(await dialog.innerText()).includes("staat nog op"), "Waarschuwing bij een foto die nergens staat.");
    await dialog.getByRole("button", { name: "Verwijderen" }).click();
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && fs.existsSync(path.join(SITE, "public/img/los.jpg"))) await page.waitForTimeout(500);
    expect(!fs.existsSync(path.join(SITE, "public/img/los.jpg")), "los.jpg is niet verwijderd.");
  });

  await step("Nieuwsbericht dupliceren met één klik", async () => {
    await page.goto(`${BASE}${SITE_PATH}/collection/nieuws`, { timeout: TIMEOUT });
    const row = page.getByRole("row").filter({ hasText: /kerst/i }).first();
    await row.waitFor();
    await row.getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Dupliceren" }).click();
    await page.waitForURL(/\/new\?kopie=/);
    await page.waitForFunction(() => [...document.querySelectorAll("input")].some((input) => input.value.endsWith("(kopie)")), null, { timeout: 30_000 });
    await shot(page, "5-dupliceren");
    await page.getByRole("button", { name: "Opslaan" }).first().click();
    const dir = path.join(SITE, "content/nieuws");
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && fs.readdirSync(dir).length < 2) await page.waitForTimeout(500);
    const files = fs.readdirSync(dir);
    expect(files.length === 2, `Geen kopie opgeslagen: ${files.join(", ")}`);
    const copy = JSON.parse(fs.readFileSync(path.join(dir, files.find((name) => name !== "2026-11-14-kerstbrood.json")), "utf8"));
    expect(String(copy.titel).endsWith("(kopie)"), `De kopie heeft niet de titel met (kopie): ${copy.titel}`);
  });

  await step("Foto met een naam die al bestaat: kiezen", async () => {
    await page.goto(`${BASE}${SITE_PATH}/media/default`, { timeout: TIMEOUT });
    await page.getByText("bloem.jpg", { exact: true }).waitFor();
    const original = fs.readFileSync(path.join(SITE, "public/img/bloem.jpg"));
    const upload = async () => {
      await page.locator("input[type=file]").first().setInputFiles({ name: "bloem.jpg", mimeType: "image/jpeg", buffer: original });
      await page.getByText("Deze foto bestaat al").waitFor({ timeout: 30_000 });
    };
    await upload();
    await shot(page, "6-foto-bestaat-al");
    await page.getByRole("button", { name: "Allebei houden" }).click();
    let deadline = Date.now() + 30_000;
    while (Date.now() < deadline && !fs.existsSync(path.join(SITE, "public/img/bloem-1.jpg"))) await page.waitForTimeout(500);
    expect(fs.existsSync(path.join(SITE, "public/img/bloem-1.jpg")), "Allebei houden maakte geen bloem-1.jpg.");

    await upload();
    await page.getByRole("button", { name: "Vervangen" }).click();
    await page.getByText("bloem.jpg is vervangen").waitFor({ timeout: 30_000 });
    expect(!fs.existsSync(path.join(SITE, "public/img/bloem-2.jpg")), "Vervangen maakte toch een nieuwe foto.");

    await upload();
    await page.getByRole("button", { name: "Overslaan" }).click();
    await page.waitForTimeout(1500);
    expect(!fs.existsSync(path.join(SITE, "public/img/bloem-2.jpg")), "Overslaan uploadde toch.");
  });

  console.log("Telefoon");
  const phone = await newContext(browser, { ...devices["iPhone 13"] });
  const mobile = await phone.newPage();
  mobile.setDefaultTimeout(TIMEOUT);
  mobile.on("pageerror", (error) => pageErrors.push(error.message));

  await step("Telefoon: startscherm met de dagelijkse klussen", async () => {
    await mobile.goto(`${BASE}${SITE_PATH}/start`, { timeout: TIMEOUT });
    // Grote knop (eerste lijst = Nieuws), onderbalk met Meer, en de hulp "Zeg het maar".
    await mobile.getByRole("link", { name: /Nieuw in Nieuws/ }).first().waitFor();
    await mobile.locator('[data-tour="tabbar"]').getByText("Meer", { exact: true }).waitFor();
    await mobile.getByRole("button", { name: /Zeg het maar/ }).click();
    await mobile.getByPlaceholder(/openingstijden/).fill("nieuws");
    await mobile.keyboard.press("Enter");
    await mobile.getByText(/^(Hier staat het|Waarschijnlijk staat het hier)$/).waitFor();
    await mobile.keyboard.press("Escape");
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(!overflow, "Het startscherm is breder dan de telefoon.");
    await shot(mobile, "4-telefoon-start");
  });

  await step("Telefoon: Meer en de lijst passen op het scherm", async () => {
    await mobile.goto(`${BASE}${SITE_PATH}/meer`, { timeout: TIMEOUT });
    await mobile.getByRole("heading", { name: "Jouw website" }).or(mobile.getByRole("heading", { name: "Pagina's" })).first().waitFor();
    await mobile.goto(`${BASE}${SITE_PATH}/collection/nieuws`, { timeout: TIMEOUT });
    await mobile.waitForTimeout(1500);
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(!overflow, "De lijst is breder dan de telefoon.");
    await shot(mobile, "4b-telefoon-lijst");
  });

  await step("Telefoon: vaste gegevens openen met de balk Bewerken / Voorbeeld / Opslaan", async () => {
    await mobile.goto(`${BASE}${SITE_PATH}/file/algemeen`, { timeout: TIMEOUT });
    // Simple fields are rows on the phone (tap = the right tool), the rest boxes.
    await mobile.locator("#entry-form :is(input, [data-phone-row])").first().waitFor();
    await mobile.getByRole("tab", { name: "Bewerken", exact: true }).waitFor();
    await mobile.getByRole("tab", { name: "Voorbeeld", exact: true }).waitFor();
    await mobile.getByRole("button", { name: /^(Opslaan|Opgeslagen)$/ }).last().waitFor();
    await shot(mobile, "5-telefoon-bewerken");
  });

  await step("Telefoon: overzicht met per veld het juiste hulpmiddel, en opslaan", async () => {
    const readAlgemeen = () => JSON.parse(fs.readFileSync(path.join(SITE, "content/algemeen.json"), "utf8"));
    // A choice of a few = big buttons; one tap picks and closes.
    await mobile.locator('[data-field="snelknop"] button').first().click();
    await mobile.getByRole("radio", { name: "Bellen", exact: true }).click();
    await mobile.locator('[data-field="snelknop"]').getByText("Bellen", { exact: true }).waitFor();
    // A phone number opens the phone keyboard.
    await mobile.locator('[data-field="telefoon"] button').first().click();
    const box = mobile.locator('[data-phone-sheet] input[type="tel"]');
    await box.waitFor();
    await shot(mobile, "5a-telefoon-veld");
    await box.fill("077 765 43 21");
    await mobile.getByRole("button", { name: "Klaar", exact: true }).click();
    await mobile.locator('[data-field="telefoon"]').getByText("077 765 43 21").waitFor();
    await mobile.getByRole("button", { name: "Opslaan", exact: true }).last().click();
    const confirm = mobile.getByRole("button", { name: /Ja, zet live/ });
    if (await confirm.isVisible({ timeout: 5000 }).catch(() => false)) await confirm.click();
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && readAlgemeen().telefoon !== "077 765 43 21") await mobile.waitForTimeout(500);
    const saved = readAlgemeen();
    expect(saved.telefoon === "077 765 43 21", `telefoon is niet opgeslagen (staat: ${saved.telefoon}).`);
    expect(saved.snelknop === "bellen", `snelknop is niet opgeslagen (staat: ${saved.snelknop}).`);
  });

  await step("Telefoon: website aanpassen toont de site met \"Tik op een tekst of foto\"", async () => {
    // Also from the menu, without ?tik: a page always opens as the site.
    await mobile.goto(`${BASE}${SITE_PATH}/file/home`, { timeout: TIMEOUT });
    await mobile.getByText("Tik op een tekst of foto", { exact: true }).waitFor();
    await mobile.getByRole("button", { name: "Alles" }).waitFor();
    await mobile.getByRole("button", { name: "Welke pagina?" }).waitFor();
    await shot(mobile, "5b-telefoon-website");
  });

  console.log("Rechten van de klant (op de server)");
  await step("Vastgezette velden blijven staan, ook via een omweg", async () => {
    const file = "content/algemeen.json";
    const before = readJson(file);
    const response = await saveFile(file, {
      name: "algemeen",
      sha: shaOf(file),
      content: {
        ...before,
        // The form always sends all seven days.
        openingstijden: ["Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag", "Zaterdag", "Zondag"]
          .map((dag) => before.openingstijden.find((regel) => regel.dag === dag) || { dag, tijden: "" }),
        naam: "Bakkerij Rooktest", kvk: "99999999", pakket: "alles-gratis",
      },
    });
    expect(response.ok, `Opslaan gaf ${response.status}: ${await response.text()}`);
    const after = readJson(file);
    expect(after.naam === "Bakkerij Rooktest", "Een gewoon veld werd niet opgeslagen.");
    expect(after.kvk === "12345678", `Alleen-lezen veld is toch veranderd: ${after.kvk}`);
    expect(after.pakket === "basis", `Verborgen veld is toch veranderd: ${after.pakket}`);
  });

  await step("Een blok dat maar één keer mag, kan niet twee keer", async () => {
    const file = "content/home.json";
    const before = readJson(file);
    const hero = before.secties.find((sectie) => sectie.type === "bovenaan");
    const response = await saveFile(file, { name: "home", sha: shaOf(file), content: { ...before, secties: [hero, ...before.secties] } });
    const answer = await response.text();
    expect(response.status === 400 && /keer|once/.test(answer), `Twee keer "Bovenaan" gaf ${response.status}: ${answer}`);
    expect(readJson(file).secties.filter((sectie) => sectie.type === "bovenaan").length === 1, "Er staan nu twee keer Bovenaan in het bestand.");
  });

  await step("Buiten de eigen map schrijven lukt niet", async () => {
    const response = await saveFile("content/nieuwsbrief/stiekem.json", { name: "nieuws", content: { titel: "Stiekem" } });
    expect(!response.ok, `Opslaan in een andere map gaf ${response.status}.`);
    expect(!fs.existsSync(path.join(SITE, "content/nieuwsbrief/stiekem.json")), "Het bestand staat er toch.");
  });

  await step("Wat de klant niet mag, kan hij ook niet opslaan", async () => {
    const postgres = require("postgres");
    const sql = postgres(process.env.DATABASE_URL, { max: 1 });
    try {
      await sql`update collaborator set permissions = ${JSON.stringify(["home"])} where user_id = 'smoke-user'`;
      const response = await saveFile("content/nieuws/2026-12-01-stiekem.json", { name: "nieuws", content: { titel: "Stiekem" } });
      expect(!response.ok, `Opslaan in Nieuws zonder toestemming gaf ${response.status}.`);
      expect(!fs.existsSync(path.join(SITE, "content/nieuws/2026-12-01-stiekem.json")), "Het bericht staat er toch.");
      const remove = await api("DELETE", `/files/${encodeURIComponent("content/nieuws/2026-11-14-kerstbrood.json")}?type=content&name=nieuws&sha=${shaOf("content/nieuws/2026-11-14-kerstbrood.json")}`);
      expect(!remove.ok, `Verwijderen in Nieuws zonder toestemming gaf ${remove.status}.`);
      expect(fs.existsSync(path.join(SITE, "content/nieuws/2026-11-14-kerstbrood.json")), "Het bericht is toch verwijderd.");
    } finally {
      await sql`update collaborator set permissions = null where user_id = 'smoke-user'`;
      await sql.end();
    }
  });

  console.log("Website (openbaar)");
  await step("Bezoekersteller antwoordt 204", async () => {
    const response = await fetch(`${BASE}/api/stats${SITE_PATH.replace(/\/main$/, "")}`, {
      method: "POST", body: JSON.stringify({ p: "/" }),
      headers: { "content-type": "text/plain", "user-agent": "Mozilla/5.0 Smoke", origin: "https://www.example.com" },
    });
    expect(response.status === 204, `Teller gaf ${response.status}.`);
  });

  await step("Kit voor de klantsites wordt geserveerd", async () => {
    for (const file of ["build.js", "preview.html", "inplannen.js", "teksttest.js", "kit.js"]) {
      const response = await fetch(`${BASE}/kit/v1/${file}`);
      const text = await response.text();
      expect(response.status === 200 && text.length > 200, `/kit/v1/${file} gaf ${response.status}.`);
    }
  });

  await step("Geen fouten in de pagina's", async () => {
    const real = pageErrors.filter((message) => !/ResizeObserver loop/.test(message));
    expect(real.length === 0, real.join("\n"));
  });

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\n${failed.length} van ${results.length} stappen mislukt.` : `\nAlles goed: ${results.length} stappen.`);
  process.exit(failed.length ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
