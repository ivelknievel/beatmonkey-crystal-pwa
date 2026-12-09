# iOS Safari-testbrief — BeatMonkey PWA's

**Datum:** 9 december 2026
**Doel:** de onderdelen testen die alleen op een echt iOS-toestel te beoordelen zijn. Chromium-mobile in Playwright is géén Safari-bewijs.

## Voor wie

Iemand met een iPhone (iOS 18 of nieuwer) en toegang tot de BeatMonkey-omgeving. Geen ontwikkel-machine nodig: alleen Safari op de telefoon.

## Links

- White Label PWA: https://go.beatmonkey.online/app/
- Crystal PWA: https://music.cyberspeeze.online/app/

Inloggen: gebruik het testaccount dat de eigenaar aanlevert. Zet géén wachtwoorden in dit document of in de chat.

## Wat te testen (per punt: verwacht / werkelijk / screenshot)

### 1. Booth-spelermenu (White Label)
Open een set → speler → `⋮` (More options).

Verwacht: menu met Open set sleeve, Share from …, Share from the start, Artist biography, Watch on YouTube, Report tracklist, Add/Replace tracklist, Mark as played, Start from 0:00. Cast/Sonos is bewust niet beschikbaar in de webspeler.

Let op: opent het menu zonder de layout te verschuiven, en sluit Escape/scrim het menu?

### 2. Watch on YouTube
Tik Watch on YouTube bij een set met bekende bron.

Verwacht: nieuwe tab op het juiste tijdstip (`&t=…s`). Zonder bron: melding + YouTube-zoekopdracht. **Belangrijk:** controleer of Safari de nieuwe tab niet blokkeert (popup-blokkade).

### 3. Report tracklist + artist gate
Tik Report tracklist bij een set waarvan de artiest twijfelachtig is.

Verwacht: ofwel "Report sent…", ofwel een dialoog "Artist first" met Now/Found en een knop "Use <artiest>". Bevestigen past de artiest aan en herhaalt het rapport.

### 4. Favoriete trackmomenten
Open een tracklist, tik het hartje bij een track. Ga naar Record bag → Tracks.

Verwacht: de track staat erbij; verwijderen met het prullenbak-icoon werkt en de lijst ververst. Let op iOS-tikgedrag: het hartje mag niet de rij openen.

### 5. Tabvolgorde Record bag
Verwacht: TRACKS | SETS | OFFLINE, met SETS geselecteerd bij openen.

### 6. Identify ("What is this? Listen along")
Alleen zichtbaar bij een ID-track. Tik erop.

Verwacht: laadstatus, daarna artiest – titel of een nette fout met Retry. Dit gebruikt de AudD-route via de backend.

### 7. Add/Replace tracklist
Tik Add tracklist in het menu of in de lege tracklist-sheet. Plak een geldige 1001Tracklists- of 1001.tl-link.

Verwacht: bevestiging en daarna een gevulde tracklist. Ongeldige URL: nette foutmelding.

### 8. Weergave en gedrag
- Vinylgroeven/glans zichtbaar op klein scherm, contrast ok.
- Tikken op set-rijen op de DJ-pagina opent de juiste set (geen dubbele navigatie).
- Catalogus: zoeken over meerdere pagina's (zoek een artiest die niet op pagina 1 staat) en "load more" tot de laatste pagina.
- Toevoegen aan beginscherm: icoon en standalone start controleren.
- Audio: achtergrond/lock screen, onderbreking door telefoongesprek, en hervatten na terugkeer.

### 9. Bekende beperkingen (niet als bug melden)
- Geen Cast/Sonos in de webspeler.
- Geen service worker/offline audio in de White Label-variant.
- OpenGraph-previews en iOS-metadata zijn PWA-specifiek.

## Rapportage

Per punt: **verwacht / werkelijk / screenshot / toestel + iOS-versie**. Geen vage "werkt niet" — minimaal de tikbare stappen die tot het probleem leidden. Stuur screenshots als bijlage, geen volledige schermopnames met accountgegevens.

## Afbakening

Deze brief dekt alleen handmatige iOS-acceptatie. Het is geen opdracht om code te wijzigen; bevindingen gaan terug naar de eigenaar.
