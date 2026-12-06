# Updraft (App, bis 3.12.2026 «KMU-Social»)

KI-Social-Media für KMU, Pilot ab 7.12.2026. Zuständig: Session «KMU-Social». Konzept und Machbarkeit eine Ebene höher (`../konzept.md`, `../machbarkeit.md`). Einrichtung für Christoph: `docs/einrichten.md`.

Name «Updraft» (Christoph 3.12.2026). Intern bleibt «kmu»: Ordner `02_Apps\KMU-Social`, Repository `updraft`, Tabellen `kmu_`, Edge Function `kmu`, Secrets `KMU_…`, R2-Ordner `kmu/`. Nur was Kunden sehen, heisst Updraft.

## Aufbau
- Web-App: Vite, reines JavaScript (`src/`). `main.js` Oberfläche, `api.js` Datenzugriff, `logic.js` reine Hilfsfunktionen, `demo.js` Beispieldaten (`?demo` in der Adresse, ohne Anmeldung).
- Daten: Supabase-Projekt QNH Core (`ermlfcvlaxaruhxczfek`), alles mit Präfix `kmu_`. Migrationen in `supabase/migrations/`, die Cron-Datei erst nach dem Deploy.
- Edge Function `kmu` (`supabase/functions/kmu/`), Deploy mit `--no-verify-jwt`. KI: Claude (`ai.ts`, `proposals.ts`), Instagram: `instagram.ts`, `publish.ts`, `stats.ts`, Medien: `media.ts`.
- Hosting: GitHub Pages, `updraft.setqnh.ch` (`.github/workflows/pages.yml`).

## Regeln
- Nichts geht ohne Freigabe eines Menschen raus. Das prüft der Trigger `kmu_posts_guard` in der Datenbank, nicht nur die Oberfläche.
- KI-Texte: keine erfundenen Fakten, Schweizer ss, keine Striche als Satzzeichen (`swissClean` in `ai.ts`).
- Cockpit-Tabellen und Cockpit-Code nicht ändern. Was aus dem Cockpit stammt (`graph.ts`), ist kopiert.
- Instagram-Schlüssel nur im Vault (`kmu_ig_<tenant>`), nie im Browser. «Instagram verbinden» mit Einmal-Link (`kmu_oauth`, 30 Minuten). Der Rückweg von Meta verbindet nichts: die App schickt Code und Link an `instagram-finish`, und nur die angemeldete Person, die verbinden gestartet hat, schliesst ab (Schutz gegen fremde Links, 6.12.2026).
- Nie doppelt posten: eine neue Freigabe nach einem Fehler hebt alte Container auf (`old_containers`), `publish.ts` prüft sie vor dem neuen Beitrag. Beiträge mehr als 12 Stunden über der Zeit oder 3 Stunden in «publishing» werden «failed» (`kmu_claim`).
- Meta «Unified login» (Facebook Login for Business mit `config_id`, Secret `KMU_IG_CONFIG_ID`), weil neue Meta-Apps keinen Instagram-Login mehr bekommen (3.12.2026). Systemnutzer-Token läuft nicht ab, alle Aufrufe über `graph.facebook.com` (`GRAPH_HOST` in `graph.ts`), Konto über `me/assigned_instagram_accounts`.
- **Supabase-Regeln (Christoph 6.12.2026: «stelle sicher, dass wir nie die supabase richtlinien verletzen»).** QNH Core ist im Gratis-Plan und wird mit Cockpit und anderen Apps geteilt.
  - Grenzen Gratis-Plan (supabase.com/pricing, 6.12.2026): Datenbank 500 MB, Speicher 1 GB, Egress 5 GB/Monat, 500'000 Funktionsaufrufe/Monat, 50'000 aktive Nutzer, Pause nach 1 Woche ohne Aktivität. Updraft-Medien liegen in R2, nie im Supabase-Speicher. Neue Cron-Jobs nicht öfter als alle 10 Minuten.
  - Anmelde-Mails: Ohne eigenes SMTP schickt Supabase nur an Mitglieder des Supabase-Teams, höchstens 2 Mails pro Stunde, nicht für Produktion gedacht (supabase.com/docs/guides/auth/auth-smtp). Kunden brauchen deshalb ein eigenes SMTP, bevor sie sich anmelden können.
  - Jede neue Tabelle: RLS an, Rechte ausdrücklich vergeben (auch `service_role`, QNH Core gibt sie nicht mehr automatisch), Trigger-Funktionen ohne EXECUTE für anon/authenticated.
  - Verbrauch: Reiter «QNH» zeigt Datenbank, Speicher und Konten von ganz QNH Core (gelb ab 70 %, rot ab 85 %, `usage.ts`, `kmu_supabase_usage`). Der Video-Helfer am Gaming-PC prüft einmal am Tag und schreibt bei Gelb oder Rot `02_AppsKMU-Socialsupabase-warnung.md` fürs Morgenbriefing (bei Grün wird sie gelöscht).
  - Nach jeder Migration `npx.cmd supabase db advisors --remote=ermlfcvlaxaruhxczfek` laufen lassen; bei `kmu_` darf nur `kmu_can_access` (gewollt) stehen.
  - Kein Spam: Updraft postet nur auf Konten, deren Inhaber angemeldet und freigegeben haben, nichts ohne menschliche Freigabe.
- Oberfläche Deutsch (Kundinnen und Kunden), Code und Commits Englisch.
- Eigene CI: Farben und Layout wie Downwind (weiss, Himmelblau-Verlauf, Tinte #12243D, schwebende Tab-Leiste), Christoph 3.12.2026. Schriften und Logo bleiben QNH.

## Planen und Kosten (Christoph 3.12.2026)
- «Vorschläge für weitere 7 Tage»: höchstens 8 Wochen im Voraus (`planRange`, `MAX_WEEKS` in `slots.ts` und `main.js`). Weitere Wochen stehen im blauen Kasten als kleine Reihen, neue Beiträge mit Ring (`weekHero`).
- KI-Grenzen in `proposals.ts` (`checkBudget`): pro Kunde `ai_per_day` (Standard 20 pro 24 Stunden, nur QNH ändert), alle zusammen `KMU_AI_PER_DAY` (Standard 200), dazu `monthly_budget_usd`.
- Startfragen beim ersten Anmelden: `src/start.js`, Antworten gehen ins Profil (`ziel`, `regelmaessig` neu, `onboarded: true`).

## Medien (gebaut 3.12.2026)
- Fotos und Videos in Cloudflare R2, im Studio-Bucket unter `kmu/<firma>/<medium>/` (`media.ts`). Der Browser lädt direkt hoch (einmalige Links vom Server), Supabase speichert nur die Zeilen (`kmu_media`).
- Fotos: der Browser macht `feed.jpg` (zugeschnitten 4:5 bis 1.91:1) und `story.jpg` (ganzes Bild). Videos: der Gaming-PC wandelt um (`tools/video-worker.mjs`, Aufgabe «QNH KMU-Video», nur Prozessor) zu `video.mp4` plus Standbilder `f1..f3.jpg`.
- Formate: Beitrag, Karussell (2 bis 10 Fotos), Reel, Story. Der Wochenplan steht in `slots.ts` (`planWeek`), die Regeln je Format in der Datenbank (`kmu_media_problem`) und gleich in `logic.js`.
- **Videos werden nach dem Posten gelöscht** (Christoph 3.12.2026): `release` in `index.ts`, erst wenn der Beitrag «published» ist und kein freigegebener Beitrag das Video noch braucht, nie bei Fehlern. `f1.jpg` bleibt als Bild für den Verlauf. Der wöchentliche Lauf räumt Reste auf.

## Prüfen
```powershell
npm.cmd test
```
```powershell
npm.cmd run test:functions
```
```powershell
npm.cmd run build
```
Video-Umwandlung ohne Upload ausprobieren:
```powershell
node tools\video-worker.mjs --probe <datei>
```
