# Technischer Gesamtaudit – Weihnachtsmarkt Backen (02.12.2026)

Verbindlicher Master: Issue #5. Kein zweites Produkt, keine neue Workspace-ID, keine produktiven Änderungen aus diesem Audit. Produktiv bei Auditbeginn: `10.5.6-transition.2`, main `eb2b188`, Vercel READY. Laufender Speicher-Hotfix: PR #11, Ausgangskandidat `c87c221`. Keine echten Geräteexporte oder IDs im Repository speichern.

## Nachweise / Werkzeuge

- GitHub: Quellcode, Masterauftrag, unveränderliche OTA-Pakete, PRs und CI geprüft. Für PR #11 lieferte GitHub Actions beim Abruf keine Läufe; daher kein Release-Gate behaupten.
- Gateway: temporärer, anschließend gelöschter Checkout exakt `c87c221` auf vorhandenem ARM-Host, Node 18.19.1, 22/22 Logiktests erfolgreich, keine zusätzlichen Installationen. Keine Browserabnahme (playwright-core nicht installiert).
- Supabase: lesende Schema-/Policy-/Advisory-Prüfung. 25 Arbeitsbereiche, einer mit Mitgliedschaft; zwei anonyme Identitäten, eine freigegebene Mitgliedschaft, null zentrale Geräteberichte. Keine Eigentümerzuordnung weiterer Arbeitsbereiche ableiten.
- Vercel: Produktionsdeployment READY; veröffentlichte Version anhand Manifest und Commit bestätigt. Native Android-Abnahme ist separat erforderlich.
- Vorliegende private Gerätesicherung: umfangreicher Jahresdatensatz samt Belegen; doppelte lokale Altkopien, fehlendes Journal; vorheriger Cloud-Abgleich der IDs, Versionsstempel und Belegprüfsummen erfolgreich. Keine privaten Rohdaten hier ablegen.

## Priorisierte Befunde / Maßnahmen

| Priorität | Befund | Abnahmekriterium |
|---|---|---|
| P0 | app1.txt: vollständige Zustände im localStorage, redundante Altkopien, Quota-Fehler; Hotfix PR #11 entfernt nur byteidentische Kopien nach geprüftem Checkpoint. | Synthetischer Near-Quota-Test, unterbrochene Migration, fehlgeschlagener Schreibvorgang und divergierende Daten; natives Gerät bestätigt. Danach transaktionales IndexedDB-Journal, keine Erfolgsmeldung vor dauerhaftem Commit, Erhalt aller Jahre und Belege, Wiederherstellungsprüfung. |
| P0 | Alte öffentliche Workspace-Kennung bleibt während Übergang gültig. Reservierungen gesperrt. | Vier Geräte einzeln zuordnen und freigeben, andere Arbeitsbereiche erhalten; produktive Legacy-Abschaltung und Reservierungsfreigabe erst nach vollständiger Absicherung. Cutover-Vorschlag erwartet bisher nur drei alte Policies und muss den inzwischen installierten restriktiven Policy sowie die Übergangs-Trigger berücksichtigen. |
| P0 | public.receipts besitzt öffentliches SELECT/INSERT/UPDATE/DELETE mit true-Policies; Tabelle ist derzeit leer. | Nutzung in allen bestehenden Releases prüfen, Altzugriff nach ausdrücklicher Freigabe schließen. Auch öffentliche Tabellenrechte der RLS-geschützten Backup-Tabelle prüfen. Keine echten Belege löschen. |
| P0 | Android MainActivity: Fallback auf LOCAL_HOST statt WEB_HOST -> origin-getrennter Speicher; onResume kann Update während offener Formulare aktivieren; Workspace-UUID kann bei fehlender Zuordnung generiert werden. | Offline nach vollständigem Beenden ohne Internet auf demselben Bestand, Neustart während Eingabe/Synchronisierung, kein automatisch neuer Workspace, sichere Updateaktivierung; ggf. nativer Wrapper-Fix mit gleicher Paketidentität/Signatur. |
| P1 | app3.txt Import überschreibt das Jahr mit aktivem Jahr. | Import falsches/fehlendes Jahr sowie Geräteexport ablehnen, unveränderte Daten. Schutz im aktuellen Kandidaten implementiert, Tests ergänzen. |
| P1 | app1.txt JSON.stringify-Vergleiche sind schlüsselreihenfolgeabhängig, JSONB kann Felder umordnen; unnötige Serialisierung großer Belege. | Objektvergleich unabhängig von Schlüsselreihenfolge, Reihenfolge von Listen bleibt relevant, geänderte Belege erkannt. Schutz im Kandidaten implementiert, isolierte Tests. |
| P1 | Ganzjahres-JSON samt Bonfotos wird bei Änderungen übertragen; bei 2,44 MB Jahreszustand entstehen hohe Transferkosten. | Metadatencheck ohne Nutzlast bei sauberem Stand, deduplizierte Belege als private Objekte bzw. getrennte Speicherung und delta-basierte Buchungssynchronisierung; Migration abwärtskompatibel, keine neue App/kein neuer Workspace. Transferbytes und Requests im isolierten Viergeräte-Test messen; keine periodischen Volluploads. |
| P1 | wm_device_status vorhanden, Client meldet nicht zentral. | Authentifizierte minimale Berichte bei Start, bestätigtem Abgleich/Fehler oder Zustandsänderung; keine Fotos/Buchungen/Tokens; deduplizieren, kein Polling. Geräteübersicht mit letzter bestätigter Revision, lokal ausstehend und Konflikten. |
| P1 | Import/Reset/Fehlersituationen brauchen stärkere Schutzmechanismen; load() fängt beschädigte Journale ab und kann Defaults anzeigen. | Fail-closed mit Export/Recovery, keine Cloud- oder Standardzustandsüberschreibung bei defektem Journal, Wiederherstellung auf isolierten Kopien. Jahreslöschung gesondert absichern und protokollieren. |
| P1 | Fachliche Buchungen: historische Produktionsabweichung, mögliche Mehrfach-Energiezeiten, Cent-Abrechnung. | Alle Buchungsarten anhand synthetischer Fixtures prüfen (Parallelproduktion, negative Ergebnisse, neutrale Einkäufe, Cent-Rundung, Strompreis-Historie, Mitternacht, Timer auf mehreren Geräten). Historische Abweichungen nur nach bestätigtem Sachabgleich korrigieren. |
| P2 | Globale render()-Aufrufe und lange Listen; Einkaufs-UI bereits verbessert, Energieaufbau erzeugt umfangreiche DOM-Strukturen. | Profiling für vier simulierte Geräte, Touch/Formular-Fokus, Tastatur, 320–650 px, große Einkaufs-/Energiehistorien, keine Voll-Renderings bei Timer-Ticks. |
| P2 | Supabase Advisors: zwei fehlende FK-Indizes und RLS-Performancehinweise. | Gezielt mit EXPLAIN / Messung prüfen, keine unnötigen Änderungen bei 25 Zeilen; RLS-Sicherheit vor Mikrooptimierung. |

## Reihenfolge / Freigaben

1. PR #11 Speicherreparatur und kleine Schutzmaßnahmen isoliert abnehmen; vor Merge explizite Freigabe, dann realer Android-Abgleich.
2. Persistenzmigration zu IndexedDB in kleinem, überprüfbarem Schritt. Snapshot und Wiederherstellungstest; keine asynchrone Erfolgsmeldung vor Commit; Notfallmodus bei Fehler. Keine neuen funktionalen Änderungen während Migration.
3. Sicherheitsmigration und Geräteübersicht. Zugriffsrechte der alten Belegtabelle und alle Arbeitsbereiche klären; passwortlose Gerätefreigabe beibehalten, Legacy-Ausnahme entfernen erst wenn Datenzugang für alle berechtigten Geräte gesichert ist.
4. Delta-/Beleg-Sync und Ressourceneffizienz, API-Vertrag und Fehler-/Retry-Tests (Postman für isolierten Vertrag; keine Live-Schreibtests), Datenmengen erfassen.
5. Fachlogik, UI/UX, Abrechnung und Reservierungen vollständig abnehmen. Vier echte Handys, Wiederverbindung, Update und Jahreswechsel. Keine Neuentwicklung auf anderer Plattform.

Keine zusätzlichen kostenpflichtigen Ressourcen, keine produktiven Datenänderungen oder Veröffentlichung im Rahmen dieser Audit-Phase. Alle offenen Punkte in Issue #5 führen; bestehende Tests nicht ersetzen.
