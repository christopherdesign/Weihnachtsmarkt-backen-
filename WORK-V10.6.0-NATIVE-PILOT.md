# V10.6.0 – getrenntes Android-Testpaket

Dieses Paket basiert auf dem geprüften Entwicklungsstand 7b92209ed724a262f6dd3772101cc1cb9a382be9 (CI 47150020183, 52/52 Prüfungen). Der ursprüngliche Android-Installationsschlüssel wurde anhand zweier erfolgreich mit apksigner geprüfter APK-Dateien (V10.5.1 und V10.6.0) bestätigt. Der signierte Kandidat enthält exakt dieselben Nutzdateien wie das CI-Build.

## Freigabestrategie
- Neuer Updatekanal mobile-release-v2.json ausschließlich für Native 10600; der vorhandene Delta-1-Kanal mobile-release.json und alle bisherigen Dateien bleiben unverändert.
- Android-Testkandidat nur manuell nach Freigabe und aktueller externer Sicherung installieren; kein APK-Link im alten Manifest, keine automatische Installation.
- Alte Android-Versionen und der normale Browser auf der Produktionsdomain werden vor jeglicher Migration abgewiesen. Isolierte Preview nutzt lokale Testdaten, keine produktive Cloud.
- Die native App muss beim ersten Start online sein; nach dem ersten Abruf des neuen Manifests vollständig schließen und erneut starten. Keine Daten löschen, nicht deinstallieren, keine Rückstufung auf ein altes APK.
- Vor der Installation im bisherigen Delta 1 unter Einstellungen alle Jahre und Offline-Journal exportieren. Falls ein Handy früher im app.local-Fallback gearbeitet hat, dessen lokale Sicherung vor der Migration ebenfalls prüfen. Kein automatischer Import oder Überschreiben des Altbestands.
- Physische Abnahme: Start, Bestandszahlen vergleichen, gespeichertes Bonfoto prüfen, Jahreswechsel, Sicherungsexport, reguläre Buchung/Abgleich, vollständiges Schließen/Offline-Start nach Cache-Bestätigung; danach Abgleich. Bei Abweichung keine weiteren Buchungen und aktuelle Sicherung exportieren.
- Reservierungen bleiben im Produktionsbetrieb gesperrt; keine weiteren Gerätefreigaben als Release-Voraussetzung. Keine produktiven Testbuchungen.

**Dieses Draft-PR darf erst nach ausdrücklicher Freigabe veröffentlicht werden.** Die native physische Abnahme steht noch aus. Der vollständige Entwicklungs-PR #12 bleibt separat offen. Die alte Produktivversion bleibt bis zum Merge dieser Staging-Änderung unberührt.
