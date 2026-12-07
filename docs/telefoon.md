# Beheer op de telefoon

Op de telefoon ziet elke klant hetzelfde, simpele beheer. Op de computer blijft
alles zoals het was. Je hoeft per site niets te bouwen: het beheerscherm leest
`.pages.yml` en zet het zelf goed. Met een paar regels stuur je het bij.

## De drie soorten inhoud

Alles in `content:` hoort bij één van drie soorten:

| Soort | Wat | Hoe de klant het aanpast |
|---|---|---|
| **Lijst** | `type: collection`: producten, auto's, nieuws, workshops | Lijst met kaartjes, statusknoppen en schakelaars |
| **Pagina** | `type: file` met `preview`, of een collectie met "pagina" in de naam | Op de site zelf tikken (stippellijnen) |
| **Vaste gegevens** | `type: file` zonder preview, of met een naam als "gegevens", "contact", "openingstijden", "algemeen" | Gewoon het formulier |

Een item in een lijst kan ook een eigen pagina op de site hebben: geef de lijst een
`preview`, dan ziet de klant bij elk item de knop Voorbeeld.

## Onderbalk en startscherm

De onderbalk is altijd **Start / hoofdlijst / Berichten / Meer**. Zonder lijst wordt de
tweede knop **Website** (de hoofdpagina, klaar om op te tikken). Berichten staat er
alleen als de site formulieren heeft.

Op Start staan een grote knop (wat de klant het vaakst doet), **Let op** (nieuwe
berichten, items zonder verplicht veld zoals een prijs), **Snel naar** (max. 3) en
**Kun je iets niet vinden? Zeg het maar**.

Zonder instellingen kiest het beheerscherm zelf: de eerste lijst wordt de tweede knop
en de grote knop ("Nieuw in ..."). Zelf kiezen:

```yaml
mobile:
  tab: occasions        # de tweede knop in de onderbalk
  main: occasions       # de grote knop op Start (een lijst = "nieuwe toevoegen")
  quick: [openingstijden, contact]   # max. 3 onder "Snel naar"
```

Per onderdeel in `content:`:

- `mobile: false` verbergt het op de telefoon (op de computer blijft het).
- `mobile: "Auto te koop zetten"` zet het onder Snel naar met die tekst op de grote knop
  als het de `main` is.

## Website aanpassen op de telefoon

Een pagina met `preview` opent op de telefoon als de site zelf, op het hele scherm.
De klant tikt op een tekst: die opent in een groot vak onderin, met **Klaar**. Een foto
opent het fotokeuzescherm. Onderin staat eerst "Tik op een tekst of foto"; zodra er iets
veranderd is, wordt dat een gele knop **Zet online** (of Opslaan bij een conceptversie).
Via **Alles** komt de klant bij de velden die niet op de site zelf te zien zijn (zoals
Google en delen). Opgemaakte tekst opent ook daar. Op de computer blijft het zoals het was.

- Een pagina opent op de telefoon altijd als de site, ook via het menu.
- Onderin staat de naam van de pagina: tik erop en kies een andere pagina (de pagina's
  van de site en de pagina's die de klant zelf maakte).
- Tik je op iets dat bij een ander onderdeel hoort (de grote foto van de homepage terwijl
  je in Algemene gegevens zit), dan gaat het beheerscherm er meteen heen en opent het dat
  vak. Heb je nog niet opgeslagen wijzigingen, dan vraagt het eerst.
- Een kaartje, rondje of regel in een lijst: in het tekstvak staan **Nog een toevoegen** en
  **Weghalen**. Op de site zelf staan ook het plusje en de prullenbak bij het aangetikte
  onderdeel. Een nieuw onderdeel begint als kopie van het aangetikte, zodat er meteen iets
  te zien en aan te tikken is.

- **+ Blok toevoegen** (tussen de blokken van een pagina): de klant kiest een blok in een
  venster onderin. Het blok komt meteen op de site met voorbeeldteksten ("Tik hier en typ:
  Kop"), de site scrolt ernaartoe en het eerste tekstvak gaat open. Links, ankers en velden
  met "(mag leeg)" blijven leeg. Zolang er nog een voorbeeldtekst op de pagina staat, weigert
  **Zet online** met uitleg. Scrollen naar het nieuwe blok vraagt de `preview.html` uit de
  kit (`nadruk` in het bericht `pagescms:preview`); een oudere preview werkt ook, maar
  scrolt dan niet mee.

## Lijsten op de telefoon

Velden in een lijst kunnen deze sleutels krijgen:

```yaml
fields:
  - name: status
    type: select
    status: true                 # statusknoppen op het kaartje (max. 3-4 keuzes)
    options:
      values: [Te koop, Gereserveerd, Verkocht]
  - name: homepage
    type: boolean
    label: Op de homepage
    quick: true                  # schakelaar op het kaartje
  - name: uitgelicht
    type: boolean
    label: Uitgelicht
    only_one: true               # maar één item tegelijk; de andere gaan vanzelf uit
  - name: prijs
    type: number
    unit: "€"                    # op het kaartje: € 12.500 (km, pk e.d. komen erachter)
```

- Een nieuw item begint op de **eerste** statuskeuze (bijv. Te koop).
- Een `type: date`-veld begint leeg (vroeger: vandaag). Wil je toch vandaag als begin,
  zet `options: { today: true }`.
- De **laatste** statuskeuze (bijv. Verkocht) zet alle schakelaars uit en laat de knop
  **Verwijderen** zien, met "Weet je het zeker?". Verwijderd is terug te zetten via
  Meer → Wat is er veranderd.
- Een item in de laatste status blijft gewoon te bewerken.
- Het eerste en laatste statuswoord worden filters boven de lijst ("Te koop 12").

## Alle velden in één rustig overzicht

Op de telefoon staan de gewone velden van een item (en van vaste gegevens) als regels,
zoals de Instellingen van een telefoon: links wat het is, rechts wat er nu staat. Leeg =
grijs "Invullen" (oranje als het verplicht is). Tik op een regel en het juiste hulpmiddel
komt onderin, met **Annuleren** en **Klaar**:

| Soort veld | Wat de klant krijgt |
|---|---|
| `string` | Groot tekstvak. Heet het veld telefoon/whatsapp, e-mail of website/link, dan komt het juiste toetsenbord |
| `text` | Groot tekstvak voor meer regels |
| `number` | Cijfertoetsenbord met de eenheid (`unit`) ernaast. Een jaartal krijgt geen punt (2021) |
| `select` (tot 8 keuzes) | Grote knoppen; één tik kiest en sluit |
| `select` (meer keuzes) | Lijst met zoekvak |
| `select` met `multiple` | Lijst om af te vinken |
| `date` | Grote kalender met Vandaag / Morgen / Leeg maken |
| `boolean` | Schakelaar meteen in de regel |

Foto's, opgemaakte tekst, lijsten, blokken en het kentekenveld (met Opzoeken) blijven zoals
ze waren. Groepjes maak je met `group`:

```yaml
- { name: merk, type: string, group: Basis }
- { name: brandstof, type: select, group: Techniek, options: { values: [Benzine, Diesel] } }
```

Velden met dezelfde `group` komen samen onder dat kopje, op de plek waar het groepje voor
het eerst voorkomt. Zonder `group` blijft alles in de volgorde van `.pages.yml`. Wil je een
veld toch als gewoon invulvak: `options: { phone_row: false }`. Op de computer verandert er
niets.

## Fotovakken met namen

```yaml
- name: fotos
  type: image
  options: { multiple: true }
  slots: [Hoofdfoto, Voor, Achter, Interieur, Dashboard, Kofferbak]
```

De klant ziet een vak per naam; een leeg vak is gestippeld met een +. De foto's vullen
de vakken op volgorde. Meer foto's dan vakken mag (die heten "Extra foto").

## Kenteken opzoeken (RDW)

Gratis, zonder AI, zonder sleutel. Het kentekenveld krijgt `rdw: kenteken`, de velden
die ingevuld moeten worden krijgen hun RDW-naam:

```yaml
- { name: kenteken, type: string, rdw: kenteken }
- { name: merk, type: string, rdw: merk }
- { name: model, type: string, rdw: model }
- { name: bouwjaar, type: number, rdw: bouwjaar }
- { name: brandstof, type: select, rdw: brandstof, options: { values: [Benzine, Diesel, Elektriciteit, Hybride] } }
- { name: kleur, type: string, rdw: kleur }
- { name: apk, type: date, rdw: apk }
- { name: vermogen, type: number, rdw: vermogen, unit: pk }
```

Ook: `carrosserie`, `deuren`, `zitplaatsen`, `cilinderinhoud`, `gewicht`. Alleen velden
op het hoogste niveau. Alleen **lege** velden worden ingevuld: wat de klant zelf typte
blijft staan, en alles blijft aan te passen. De browser vraagt het direct aan de RDW
(opendata.rdw.nl), dus het kost op de server niets.

## "Zeg het maar"

De klant typt wat hij wil ("openingstijden met kerst"). Eerst zoekt het beheerscherm
zelf in de namen van alles wat de klant mag aanpassen. Alleen als dat niets duidelijks
oplevert, kiest de gratis AI-hulp de beste plek (telt mee in dezelfde gratis
daglimiet als de schrijfhulp). Het laat alleen zien **waar** het staat;
er verandert niets tot de klant het zelf aanpast.

## Rechten

Wat een klant niet mag aanpassen, ziet hij ook niet: niet in de onderbalk, niet onder
Meer en niet in "Zeg het maar".
