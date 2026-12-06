# Updraft einrichten (für den Pilot ab Montag, 7.12.2026)

Gesamtdauer etwa 1,75 Stunden. Die Schritte der Reihe nach machen. Wo «Claude» steht, sagst du Claude Bescheid, und Claude macht den Rest.

Geheime Schlüssel (App-Secret von Meta) gibst du selbst ein, nie in einen Chat.

Projekt: QNH Core, Projekt-ID `ermlfcvlaxaruhxczfek`.

---

## Schritt 0: Supabase wieder freischalten (10 Min, zuerst!)

Seit dem 1.12. ist die Organisation über dem Kontingent («Grace period is over»). Solange das so ist, antwortet QNH Core nicht oder nur teilweise, und Updraft kann nichts speichern. (Fotos und Videos liegen nicht bei Supabase, sondern in Cloudflare R2, siehe Schritt 3b.)

1. [supabase.com/dashboard](https://supabase.com/dashboard) öffnen, oben «Review billing».
2. Entweder auf den Pro-Plan wechseln (25 $ pro Monat plus Rechenzeit, mit 3 Projekten etwa 45 $), oder Speicher aufräumen.
3. Für einen Pilot mit echtem Kunden empfehle ich den Pro-Plan: Der Gratis-Plan pausiert Projekte und hat kein Backup.

## Schritt 1: Meta-App «Updraft» anlegen (25 Min)

Neue Meta-Apps bekommen seit Herbst 2026 nur noch den «Unified login» (Anmeldung über Facebook, Christoph hat es am 3.12. so gesehen). Updraft ist darauf gebaut.

1. [developers.facebook.com/apps](https://developers.facebook.com/apps) öffnen, «App erstellen».
2. Anwendungsfall: «Nachrichten und Inhalte auf Instagram verwalten» (Gruppe «Content Management»). Name: `Updraft`.
3. Business-Portfolio: Meta verlangt eines. Ein eigenes Portfolio «QNH» anlegen (Gmail-Adresse reicht, keine Verifizierung nötig). Nach dem Handelsregister umbenennen in «QNH GmbH» und verifizieren lassen. Nicht Leeside Lab nehmen.
4. In der App: «Anwendungsfälle» → Instagram API → «Anpassen» → «API setup with Unified login».
5. Bei «Weiterleitungs-URL» genau das eintragen und «Speichern»:
   `https://ermlfcvlaxaruhxczfek.supabase.co/functions/v1/kmu`
6. «Neue Konfiguration erstellen»: Name `Updraft`, Login-Variante «Allgemein», Zugriffstoken «Systemnutzer-Zugriffstoken», Ablauf «Nie», Assets nur «Instagram-Konten», Berechtigungen `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`. Speichern und die **Konfigurations-ID** (lange Zahl) notieren.
7. Zahnrad links unten → «Einstellungen» → «Allgemeines»: **App-ID** und **App-Geheimcode** (das Geheimnis nur selbst im Terminal eingeben, Schritt 3).
8. Tester: «App-Rollen» → «Rollen» → «Instagram-Tester» hinzufügen, mit dem Instagram-Namen (z. B. `flying_orville`). Die Einladung kommt ohne Mail. Der Kontoinhaber nimmt sie an unter instagram.com/accounts/manage_access → «Tester-Einladungen». Danach verschwindet «Ausstehend». Konfigurations-ID von QNH: `1142687345138821` (nicht geheim).
9. Das Instagram-Konto muss ein Business- oder Creator-Konto sein (Instagram-App: Einstellungen → Kontoart) und bei der Anmeldung als Asset ausgewählt werden.

Die App bleibt im Entwicklungsmodus. Das reicht für den Pilot. Für Kunden ohne Tester-Rolle braucht es später die Verifizierung des Portfolios und die App-Prüfung.

Noch nicht ausprobiert: ob das Instagram-Konto dazu in einem Business-Portfolio (Meta Business Suite) liegen muss, das der Person gehört, die sich anmeldet. Das zeigt der erste Test mit Orville. Steht bei der Anmeldung kein Instagram-Konto zur Auswahl, Orville in der Meta Business Suite in ein Portfolio aufnehmen.

## Schritt 2: Datenbank einspielen (5 Min)

1. Supabase → QNH Core → «SQL Editor» → «New query».
2. Den ganzen Inhalt von `supabase\migrations\20261203100000_kmu.sql` einfügen, «Run». Es muss «Success» kommen.
3. Die zweite Datei (`…_kmu_cron.sql`) erst nach Schritt 4.

Oder Claude macht das, wenn du das Supabase-Passwort im Terminal selbst eingibst.

## Schritt 3: Schlüssel hinterlegen (5 Min)

Im Terminal im Ordner `C:\QNH\02_Apps\KMU-Social\app`:

```powershell
npx.cmd supabase secrets set KMU_IG_APP_ID=<App-ID> KMU_IG_APP_SECRET=<App-Geheimcode> KMU_IG_CONFIG_ID=<Konfigurations-ID> KMU_APP_URL=https://updraft.setqnh.ch/ --project-ref ermlfcvlaxaruhxczfek
```

`ANTHROPIC_API_KEY` und `SOCIAL_CRON_SECRET` sind vom Cockpit schon da, die R2-Schlüssel vom Studio auch (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`). Updraft legt seine Dateien im selben Bucket unter `kmu/` ab, getrennt vom Studio.

## Schritt 3b: R2 für Uploads vom Handy öffnen (5 Min)

Die Kunden laden Fotos und Videos direkt vom Handy in R2. Dafür braucht der Bucket eine CORS-Regel.

1. [dash.cloudflare.com](https://dash.cloudflare.com) → R2 → Bucket `qnh-studio` → Settings → «CORS Policy» → Edit.
2. Was schon drinsteht (Cockpit), stehen lassen. Diesen Eintrag dazufügen (innerhalb der eckigen Klammern, mit Komma getrennt):

```json
{ "AllowedOrigins": ["https://updraft.setqnh.ch"], "AllowedMethods": ["PUT", "GET", "HEAD"], "AllowedHeaders": ["Content-Type"], "MaxAgeSeconds": 3600 }
```

3. Speichern. Platz: Fotos etwa 1 MB, Videos werden nach dem Posten gelöscht. Die 10 GB gratis reichen für den Pilot gut.

## Schritt 4: Funktion hochladen (Claude, 5 Min)

```powershell
npx.cmd supabase functions deploy kmu --project-ref ermlfcvlaxaruhxczfek --no-verify-jwt
```

Danach die Datei `…_kmu_cron.sql` wie in Schritt 2 im SQL Editor ausführen. Ab dann laufen: Veröffentlichen alle 10 Minuten, Aufräumen montags, neue Vorschläge donnerstags früh. Die Instagram-Schlüssel laufen nicht ab.

## Schritt 4b: Videos umwandeln am Gaming-PC (Claude, 5 Min)

Videos vom Handy wandelt der Gaming-PC für Instagram um (nur Prozessor, keine Grafikkarte, niedrige Priorität). Dafür eine Windows-Aufgabe «QNH KMU-Video», alle 5 Minuten:

```powershell
powershell -ExecutionPolicy Bypass -File C:\QNH\02_Apps\KMU-Social\app\tools\video-worker-task.ps1
```

Braucht ffmpeg (ist installiert) und die Cockpit-Anmeldung am Gaming-PC (ist da). Protokoll: `%USERPROFILE%\.qnh-machine\kmu-video.log`. Ohne Ton bekommt ein Video eine leise Tonspur; legst du Musik mit Lizenz in `C:\QNH\02_Apps\KMU-Social\musik\`, nimmt er diese.

## Schritt 5: Webseite online stellen (15 Min)

Gleich wie beim Cockpit (`01_Firma\cockpit\docs\hosting.md`):

1. [github.com/new](https://github.com/new): Name `updraft`, «Public», nichts ankreuzen. Öffentlich heisst: man sieht den Programmcode, keine Daten und keine Schlüssel.
2. Claude Bescheid geben, Claude lädt den Code hoch.
3. Im Repository → Settings → Secrets and variables → Actions → Variables: `VITE_SUPABASE_URL` und `VITE_SUPABASE_ANON_KEY`, dieselben Werte wie `VITE_QNH_…` beim Cockpit.
4. Settings → Pages → Source «GitHub Actions», Custom domain `updraft.setqnh.ch`.
5. Infomaniak → `setqnh.ch` → DNS: CNAME `updraft` → `christophumbricht-dev.github.io.`
6. Supabase → QNH Core → Authentication → URL Configuration → «Redirect URLs»: `https://updraft.setqnh.ch/` hinzufügen. Sonst führt der Anmelde-Link ins Cockpit statt in Updraft.

## Schritt 6: Kunde einladen (10 Min)

1. Du meldest dich auf `updraft.setqnh.ch` an (gleiche E-Mail wie im Cockpit). Du siehst den Reiter «QNH».
2. Dort unter «Neue Firma»: Firmenname und E-Mail, dann «Anlegen». Das legt auch sein Konto an.
3. Der Kunde meldet sich auf `updraft.setqnh.ch` an (Link oder 6-stelliger Code per E-Mail) und macht die drei Schritte, die oben in «Woche» stehen: Profil, mindestens 5 Fotos oder Videos, Instagram verbinden.
4. Danach «Vorschläge für die nächsten 7 Tage». Nach etwa einer Minute stehen die Beiträge da.

## Schritt 7: Erster Test (10 Min)

1. Einen Vorschlag freigeben, Zeitpunkt in 10 Minuten.
2. Nach spätestens 20 Minuten ist er auf Instagram, und der Status heisst «Veröffentlicht». Bei Reels kann Instagram länger brauchen; dann steht «Instagram verarbeitet die Datei noch» auf der Karte, und der nächste Durchgang macht weiter.
3. Mit Orville (@flying_orville) zuerst: ein Foto-Beitrag, dann ein Reel, dann eine Story. Ob Stories bei einem Creator-Konto über die Schnittstelle gehen, ist nicht sicher; das zeigt dieser Test.
4. Geht etwas schief, steht der Grund auf der Karte. Claude schaut sich dann das Protokoll der Funktion an.

## Wie der Pilot läuft

- Donnerstag früh macht die KI Vorschläge für die nächste Woche (an den Tagen und zur Zeit im Profil): aus neuen Videos Reels, einmal pro Woche ein Karussell mit 3 Fotos, sonst Foto-Beiträge, dazu die Stories.
- **Videos werden nach dem Posten gelöscht** (Original und umgewandelte Fassung; ein kleines Standbild bleibt für den Verlauf). Erst wenn Instagram den Beitrag bestätigt hat, nie bei Fehlern. Fotos bleiben, bis der Kunde sie löscht.
- Der Kunde gibt frei, ändert den Text, lässt neu schreiben oder lehnt ab. Ohne Freigabe geht nichts raus, das prüft die Datenbank.
- Beim ersten Anmelden kommen die «Startfragen» (7 kurze Bildschirme, etwa 5 Minuten): Firma, Angebot, was Instagram bringen soll, Themen, Ton, wie oft, Hashtags. Daraus entstehen Profil und Rhythmus. Später wieder unter «Profil».
- «Vorschläge für weitere 7 Tage» plant Woche um Woche voraus, höchstens 8 Wochen.
- Kosten: etwa 3 bis 5 Rappen pro Vorschlag. Grenzen: pro Kunde 20 KI-Texte in 24 Stunden (Spalte `ai_per_day` in `kmu_tenants`, ändert nur QNH), alle Kunden zusammen 200 pro Tag (Secret `KMU_AI_PER_DAY`, sonst 200), pro Kunde 10 $ im Monat (`monthly_budget_usd`). Im schlimmsten Fall also etwa 1 $ pro Kunde und Tag, höchstens etwa 8 $ pro Tag für alle.
- Im Reiter «QNH» siehst du pro Kunde: Freigabe-Quote, wie viel unverändert freigegeben wird, Zeitaufwand pro Woche, Kosten.
