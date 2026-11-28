# Projektkonzept, User Flow & Geplante Umsetzung — TUM Live Active-Recall Add-on

> **Kontext-Dokument (High-Level Plan & Produktvision)**
> **Autor:** Carlo Lubeseder & Team 01 (HackaTUM / Reply Challenge)

Dieses Dokument beschreibt unsere gemeinsame Produktidee, den vollständigen User Flow (für Studierende und Lehrende) sowie die von uns geplante technische Umsetzung für **TUM Live**.

---

## 1. Ausgangslage & Problemstellung

- **Online statt Hörsaal:** Die meisten Studierenden besuchen Vorlesungen nicht mehr vor Ort. Nur rund **20 %** sitzen physisch in der Vorlesung (VL), während rund **80 %** die Aufzeichnungen online über das Portal **TUM Live** (`live.rbg.tum.de`) anschauen.
- **Konzentrationsverlust nach 20–25 Minuten:** Viele Studierende starten motiviert und konzentriert in ein Vorlesungsvideo, werden aber nach **20–25 Minuten** müde oder lassen sich ablenken. Manche greifen zum Smartphone und checken Benachrichtigungen, andere schauen weiter auf den Bildschirm, ohne gedanklich wirklich aufzupassen (*Schein-Aufmerksamkeit*).
- **Fehlende Rückkopplung für Lehrende:** Da der Großteil der Studierenden zu Hause schaut, fehlt Lehrenden und der Übungsleitung das direkte Feedback aus dem Hörsaal darüber, welche Konzepte der aktuellen Vorlesung wirklich verstanden wurden und wo noch große Verständnisprobleme bestehen.

---

## 2. Unsere Lösung (High-Level Idee)

Wir bauen ein **Browser-Add-on für TUM Live** (inkl. Backend und gesonderter Lehrenden-Webseite), das Studierende aktiv in die Vorlesung einbindet und ihr Denken genau dann anregt, wenn die Aufmerksamkeit zu sinken beginnt:

1. **Active Recall im richtigen Moment:** Nach etwa **20 Minuten** (an einer natürlichen Satz-/Sprechpause, ohne den Professor mitten im Satz zu unterbrechen) pausiert das Video und blendet ein kurzes **Multiple-Choice-Quiz** (Standard: **3 Fragen**) über den Stoff der letzten ~20 Minuten ein.
2. **Sofortiger Realitätscheck & positiver Lernreiz:** Studierende müssen ihr Wissen aktiv abrufen und merken sofort, ob sie wirklich aufgepasst haben. Richtige Antworten setzen einen direkten Belohnungsreiz.
3. **Gezielter Video-Rücksprung statt Überforderung:** Ist der Nutzer unsicher oder beantwortet eine Frage falsch, kann er mit einem Klick exakt an die Stelle im Video zurückspringen, an der der Professor diesen Punkt erklärt hat — und danach nahtlos zum Quiz zurückkehren.
4. **Echtes Verstehen statt fotografischem Gedächtnis:** Am Vorlesungsende erhalten Studierende eine Zusammenfassung. Falsch beantwortete Fragen formuliert ein LLM im Hintergrund neu um, sodass beim Wiederholen dasselbe Wissen abgefragt wird, man die Lösung aber nicht einfach am bekannten Wortlaut wiedererkennt. Zudem lassen sich gezielt weitere Fragen zu individuellen Schwachstellen generieren und exportieren.
5. **Kontrolle & Lernanalyse für Lehrende:** Über eine eigene Webseite können Professor und Übungsleitung die KI-generierten Fragen prüfen, anpassen, pinnen oder eigene Fragen ergänzen und sehen anhand anonymer Statistiken (z. B. Anteil richtiger Antworten), welche Themen in der nächsten Vorlesung oder auf dem nächsten Übungsblatt nochmals vertieft werden sollten.

---

## 3. Grundprinzipien der User Experience

- **Zero Setup:** Nach der Installation funktioniert das Add-on auf der nächsten TUM-Live-Aufzeichnung sofort — ohne Account, ohne Login und ohne Pflicht-Konfiguration.
- **Pausen nur an natürlichen Stellen:** Ein Quiz schneidet niemals einen Satz oder eine laufende Erklärung ab. Die KI kombiniert die Struktur des Transkripts mit den Sprechpausen (`silences[]`) von TUM Live, um erst nach einem abgeschlossenen Gedanken anzuhalten.
- **Volle Kontrolle für Studierende:** Jedes Quiz kann jederzeit übersprungen werden (`Skip quiz` / `Esc`), und das Video läuft niemals von selbst weiter, während man noch liest. Intervall und Fragenanzahl sind frei anpassbar.
- **Feedback erklärt statt nur zu bewerten:** Jede Antwort liefert eine kurze, verständliche Erklärung sowie den direkten Sprung zur passenden Stelle in der Vorlesung.
- **Datenschutz als Standard (DSGVO / Zero-PII):** Der persönliche Lernstand und Antwortverlauf bleiben lokal im Browser. Keine TUM-Kennung, keine Cookies und keine IP-bezogenen Nutzerprofile verlassen das Gerät. Für Lehrende wird beim Erstversuch lediglich ein komplett anonymer Statistik-Zähler übertragen (im Popup jederzeit abschaltbar).
- **Sprachkonzept:** Die Benutzeroberfläche (Buttons/Labels) ist einheitlich auf Englisch gehalten; die generierten Quizfragen und Erklärungen passen sich automatisch der gesprochenen Sprache der jeweiligen Vorlesung (**Deutsch** oder **Englisch**) an. Im Pausen-Chat antwortet die KI in der Sprache der gestellten Frage.

---

## 4. User Flow — Studierende

### Schritt 1: Installation & Onboarding
1. Der Studierende installiert die Browser-Extension (Chrome/Chromium oder Firefox).
2. Ein kompakter einseitiger Welcome-Tab erklärt das Prinzip in drei Sätzen, zeigt die Standardeinstellungen und erinnert daran, das Add-on in der Browser-Leiste anzupinnen.

### Schritt 2: Vorlesung auf TUM Live öffnen
1. Der Studierende öffnet wie gewohnt eine Vorlesungsaufzeichnung auf `live.rbg.tum.de`.
2. Wurde das Video noch nie verarbeitet, schneidet das Backend anfängliche Stille (Dead Air vor Vorlesungsbeginn) ab und verarbeitet zuerst das erste ~25-Minuten-Segment im Hintergrund. Der Studierende kann sofort losschauen — bis Minute 20 steht der erste Quiz-Block ohne Wartezeit bereit, während der Rest im Hintergrund nachläuft.

### Schritt 3: Lernintensität anpassen (optional über das Toolbar-Popup)
Über das Extension-Icon in der Browserleiste lassen sich die Einstellungen jederzeit mit sofortiger Wirkung anpassen:

| Einstellung | Optionen | Standard (Default) |
| :--- | :--- | :--- |
| **Quizzes für diese Vorlesung** | An / Aus | An |
| **Abstand / Häufigkeit** | **Alle N Minuten** (10, 15, **20**, 30) oder **N-mal pro Vorlesung** (2–6) | Alle ~20 Min. |
| **Fragen pro Quiz-Stopp** | 1–5 | 3 |
| **Anonyme Statistik teilen** | An / Aus | An |

- Die Zeiten sind Zielwerte: Jedes Quiz rastet auf den nächsten sinnvollen Pausen-Slot ein.
- Im Popup sieht der Studierende außerdem seinen aktuellen Anteil richtig beantworteter Fragen (z. B. **80 %**) und kann jederzeit die Vorlesungs-Zusammenfassung öffnen.

### Schritt 4: Vorlesung schauen & manueller Pausen-Helfer („Explain what just happened“)
- **Ungestörtes Bild beim Abspielen:** Solange das Video läuft, liegt **keinerlei Overlay** über dem Video (auch der Live-Score wird nur im Quiz-Fenster und im Popup angezeigt).
- **Manuelle Pause → „Explain what just happened“:** Drückt der Studierende von sich aus auf Pause (außerhalb eines Quiz-Stopps), erscheint unten im Player ein dezenter Button **„Explain what just happened“**, ohne die Folie zu verdecken. Erst ein Klick darauf öffnet ein kompaktes Seiten-/Eck-Panel mit einer KI-Kurzerklärung der letzten ~2–3 Minuten (Transkript + aktuelle Folie; mit Live-Frame-Fallback, falls die Stelle noch nicht transkribiert ist) sowie einem **Chat** für konkrete Rückfragen. Beim Weiterabspielen schließt sich das Panel automatisch.

### Schritt 5: Ein Quiz-Block erscheint
1. An der passenden Sprechpause nach rund 20 Minuten hält das Video sanft an und zeigt direkt im Video.js-Player-Container ein zentriertes Quiz-Overlay (funktioniert identisch im Normal- und im **Vollbildmodus**).
2. Die Kopfzeile zeigt den Fortschritt im Block (z. B. **Question 1 of 3**), den bisherigen Vorlesungs-Score (z. B. **80 %**) sowie die Herkunft der Frage (**KI-generiert** vs. **✓ Vom Lehrstuhl geprüft**).

### Schritt 6: Fragen beantworten oder Stelle nochmals anschauen („Rewatch“)
1. **Vor dem Antworten nachschauen:** Ist der Studierende überfordert oder unsicher, springt er per Klick direkt an die exakte Video-Stelle zurück, an der der Professor den Inhalt erklärt hat. Währenddessen erscheint im Player ein schwebender **„Zurück zum Quiz (MM:SS)“**-Button. Kehrt er vor dem Antworten zum Quiz zurück, werden die Antwortoptionen neu gemischt, damit man sich keine Positionen merkt.
2. **Direktes Feedback nach Auswahl einer Antwort:**
   - **Richtig:** Die gewählte Option wird grün markiert, begleitet von einer kurzen Erklärung.
   - **Falsch:** Die gewählte Option wird rot, die richtige grün markiert, und eine kurze Erklärung erläutert den Grund. Gleichzeitig stößt das Backend im Hintergrund bereits die sprachliche **LLM-Neuformulierung** dieser Frage für die End-Wiederholung an.
   - **„Rewatch this part“:** Auch nach der Antwort kann man direkt zur Erklärstelle im Video zurückspringen und über den schwebenden Button wieder in den laufenden Quiz-Block zurückkehren.
3. **Weiter / Überspringen:** Mit **Next question** (oder `Enter`) geht es zur nächsten Frage des Blocks. Über **Skip quiz** (oder `Esc`) lässt sich das Quiz jederzeit überspringen (übersprungene Fragen zählen als *skipped*, nicht als falsch).

### Schritt 7: Quiz-Block abschließen & weiterschauen
1. Eine kurze Block-Auswertung zeigt z. B. **„2 of 3 correct“** mit einem Status-Punkt pro Frage.
2. Mit **Continue watching** (oder `Enter`) schließt sich das Overlay und die Vorlesung läuft genau an der pausierten Stelle weiter.

### Schritt 8: Ende der Vorlesung — Zusammenfassung, Vertiefung & Export
Am Ende des Videos (oder jederzeit über das Popup) öffnet sich die Gesamtübersicht der Vorlesung:
- **Gesamtergebnis:** z. B. **„7 of 9 correct (78 %)“** sowie eine Aufschlüsselung nach Quiz-Blöcken inkl. Zeitstempeln.
- **Review answers:** Lese-Ansicht aller gestellten Fragen mit eigener Auswahl, richtiger Lösung, Erklärung und Sprunglink ins Video.
- **Retry mistakes (ohne Auswendiglernen):** Fragt gezielt falsch beantwortete und übersprungene Fragen erneut ab. Falsch beantwortete Fragen präsentiert das LLM **in neu formulierter Form** (gleiches Konzept, neuer Wortlaut und neue Antwortoptionen), damit echtes Verständnis statt fotografischem Gedächtnis geprüft wird.
- **Weitere Fragen zu Schwachstellen generieren:** Erzeugt auf Wunsch neue Zusatzfragen aus dem Vorlesungs- und Folienkontext genau der Themenbereiche, in denen der Studierende Schwierigkeiten hatte.
- **CSV- & Anki-Export:** Zwei Export-Buttons (jeweils wählbar für *alle gestellten Fragen* oder *nur Fehler/Übersprungene*):
  1. **Anki-Deck (`.csv` / `.tsv`)** — Vorderseite mit Frage & Antwortoptionen, Rückseite mit Lösung, Erklärung und Zeitstempel-Link zur Vorlesung.
  2. **Klassische Tabellen-CSV** — alle Spalten sauber getrennt.

### Wichtige Sonderfälle (Edge Cases)

| Situation | Geplantes Verhalten |
| :--- | :--- |
| Vorspulen über einen Quiz-Punkt hinweg | Keine überraschende Zwangspause. |
| Zurückspulen über ein bereits erledigtes Quiz | Das bereits abgeschlossene Quiz wird nicht erneut gestellt. |
| Tab schließen und später weiterschauen | Fortschritt bleibt lokal im Browser gespeichert; erledigte Quiz-Blöcke bleiben erledigt. |
| Sehr kurze Vorlesung | Weniger Quiz-Stopps (maximal ein Stopp pro 10 Minuten Vorlesungsinhalt). |
| Erhöhte Wiedergabegeschwindigkeit (z. B. 1,5× / 2×) | Funktioniert identisch, da sich die Stopps nach der Videozeit richten, nicht nach der Uhrzeit. |
| Vollbildmodus | Alle Overlays, Rücksprung-Buttons und Pausen-Panels liegen innerhalb des Players und funktionieren auch im Vollbild. |
| Für ein Video können keine Fragen erzeugt werden | Dezenter einmaliger Hinweis im Popup; das Add-on stört das Schauen nicht. |

---

## 5. User Flow — Lehrende (Professor & Übungsleitung)

Über eine gesonderte **Next.js-Webseite** (für den Prototyp direkt ohne Login-Hürde zugänglich) erhalten Lehrende Einblick und volle Kontrolle:

1. **Kurs- & Vorlesungsübersicht + Vorab-Import:**
   - Übersicht aller bereits verarbeiteten Vorlesungen eines Kurses inkl. Bearbeitungsstatus, Fragenanzahl und durchschnittlicher Erfolgsquote.
   - Möglichkeit, eine Vorlesung schon vorab per **TUM-Live-URL** einzuspielen und optional das zugehörige **Folien-PDF** (z. B. aus Moodle) hochzuladen.
2. **Qualitätskontrolle & Fragen-Kuratierung:**
   - KI-generierte Fragen sind standardmäßig direkt mit dem Hinweis *„KI-generiert“* aktiv, damit kein Flaschenhals entsteht.
   - Professor und Übungsleitung können jede Frage im Detail einsehen, Text/Antworten/Erklärung **editieren**, unpassende Fragen **deaktivieren**, geprüfte Fragen mit dem Siegel **„✓ Vom Lehrstuhl geprüft“** versehen, besonders wichtige Fragen als **„Pflichtfrage“ pinnen** (werden bevorzugt ausgespielt) oder **eigene Fragen hinzufügen**.
3. **Anonyme Lernanalyse für die nächste Vorlesung & Übungsblätter:**
   - Auswertung pro Vorlesung, Thema und Einzelfrage: Prozentsatz richtiger Antworten, Verteilung der gewählten Antwortoptionen (`A / B / C / D` zur Erkennung typischer Fehlvorstellungen) sowie Anteil der Studierenden, die vorab ins Video zurückspringen mussten.
   - Automatische Hervorhebung schwieriger Themenbereiche, damit Lehrende diese in der nächsten Vorlesung gezielt nochmals aufgreifen oder auf dem kommenden Übungsblatt vertiefen können.

---

## 6. Geplante Konkrete Umsetzung (Architektur & AWS-Pipeline)

Wir setzen auf der bestehenden Drei-Komponenten-Struktur des Repositories (`extension/`, `backend/`, `frontend/`) und **AWS in `eu-central-1`** (Ressourcen-Prefix `team01-`, u. a. **Amazon S3**, **Amazon Transcribe**, **Amazon Bedrock** mit `eu.` Inference Profiles sowie **PostgreSQL**; perspektivisch auf AWS deploybar) auf:

```mermaid
flowchart LR
    TL["TUM Live Stream\n(Audio + PRESENTATION + silences[])"] --> BE["FastAPI Backend\n(ffmpeg + Chunk-Pipeline)"]
    BE --> S3["Amazon S3\n(team01-...)"]
    S3 --> TR["Amazon Transcribe\n(DE / EN Auto-Detect)"]
    BE --> BR["Amazon Bedrock (eu.*)\n(Folien-Kontext, Pausen-Slots,\nFragenpool, Rephrasing & Chat)"]
    TR --> DB[("PostgreSQL\n(Einmaliges Caching\npro Video-ID)")]
    BR --> DB
    DB <--> EXT["Browser-Extension\n(TUM Live Player Overlay)"]
    DB <--> FE["Lehrenden-Webseite\n(Kuratierung & Analyse)"]
```

### Die 4 Kernschritte unserer Verarbeitungs-Pipeline

1. **Zero-Wait-Transkription & gemeinsame Folien-Verknüpfung:**
   - Über die TUM-Live-Stream-Metadaten (`playlistUrl` und `silences[]`) schneidet das Backend zunächst stille Vorlauf-/Nachlaufzeiten ab und verarbeitet **zuerst den ersten ~25-Minuten-Chunk** (damit das erste Quiz rechtzeitig vor Minute 20 bereitsteht; die restlichen Abschnitte folgen automatisch im Hintergrund).
   - `ffmpeg` zieht die Audiospur aus dem Stream, lädt sie auf **Amazon S3** hoch und startet **Amazon Transcribe** (inkl. automatischer Deutsch/Englisch-Erkennung und wortgenauer Zeitstempel).
   - Parallel erkennt `ffmpeg` im `PRESENTATION`-Stream automatisch Folienwechsel, extrahiert Keyframes mit Zeitstempel und lässt Text, Formeln und Diagramme über ein multimodales **Amazon-Bedrock**-Modell auslesen (optional ergänzt durch hochgeladene Folien-PDFs). Transkript und Folien werden zeitlich zu einem gemeinsamen Vorlesungskontext verknüpft.
2. **Natürliche Pausen-Slots & Fragenpool erzeugen:**
   - Auf Basis des verknüpften Transkript- und Folienkontexts sowie der Sprechpausen (`silences[]`) ermittelt ein LLM auf **Amazon Bedrock**:
     - alle **natürlichen Pausen-Slots**, an denen ein Satz und eine Erklärung wirklich abgeschlossen sind, sowie
     - einen **bewerteten Fragenpool** zu den zentralen Erkenntnissen (*Core Insights*) der Vorlesung — jeweils mit 4 Antwortoptionen, kurzer Begründung, Themen-Tag, Wichtigkeits-Score und dem exakten **Antwort-Zeitstempel** im Video.
3. **Dynamische Auswahl im gewählten Nutzer-Intervall:**
   - Während der Studierende die Aufzeichnung schaut, wählt die Extension passend zum eingestellten Ziel-Intervall (Standard: alle ~20 Min., bzw. in Abschnitten rund um die besten Stellen) den nächsten natürlichen Pausen-Slot aus, sodass nichts mitten im Satz unterbrochen wird, und spielt die **3 wichtigsten Fragen** (bzw. vom Lehrenden gepinnte Pflichtfragen) zum gerade gesehenen Abschnitt aus.
4. **Einmaliges Speichern & Mock-/Seed-Modus für die Entwicklung:**
   - Jedes einmal transkribierte und analysierte Video erhält im Backend eine eigene eindeutige ID und wird vollständig in **PostgreSQL** gespeichert (`transcript_segments`, `slide_contexts`, `break_slots`, `questions`, `question_rephrases`, `anonymous_attempts`), sodass nachfolgende Studierende sofort ohne erneute Transkription darauf zugreifen.
   - Solange AWS-Zugangsdaten in einer lokalen Entwicklungsumgebung noch nicht hinterlegt sind (`MOCK_AWS=true` bzw. Seed-Skript), lässt sich dieselbe Pipeline sauber gekapselt mit realistischen Beispiel-Transkripten und Fragen betreiben, sodass Extension und Lehrenden-Dashboard jederzeit End-to-End getestet werden können.
