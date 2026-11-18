# Fliegenhirn fährt

Das komplette Gehirn einer Fruchtfliege – alle 139.255 Nervenzellen aus dem [FlyWire-Connectom](https://flywire.ai) – steuert ein Auto in **BeamNG.drive**, lernt dabei besser zu fahren, und man sieht live, welche Teile des Gehirns gerade aktiv sind.

Entstanden als Schulprojekt für zwei Fragen:

- **Biologie:** Was kann ein Connectom (der „Schaltplan“ eines Gehirns) über ein Gehirn erklären – und was bleibt offen?
- **Philosophie:** Sollten wir Maschinen unsere Arbeit machen lassen?

## Was ist echt, was haben wir hinzugefügt?

| | |
|---|---|
| **Echt** | Die Verschaltung: 139.255 Nervenzellen und ihre Verbindungen (FlyWire, Snapshot 783). Ihre Lage im Gehirn. Welcher Botenstoff erregt oder hemmt. |
| **Nachgebaut** | Das Feuern der Zellen nach dem Modell von Shiu et al. 2024 (Nature). |
| **Hinzugefügt: Ermüdung** | Ohne Ermüdung kippt das nachgebaute Gehirn bei starkem Seh-Signal in einen Dauerzustand, in dem alles feuert. Echte Nervenzellen ermüden – das steht nicht im Schaltplan. ([Machbarkeitstest](docs/feasibility.md)) |
| **Hinzugefügt: Augen** | Was das Auto „sieht“ (Straßenrand links/rechts, Kurve, Hindernis vorn) wird zu Signalen auf Sehzellen (Mi1, Tm3) und Bewegungsmeldern (LC4, LPLC2). Die Lichtsinneszellen selbst sind in den Daten kaum verbunden. |
| **Hinzugefügt: Lenkrad und Pedale** | Die absteigenden Nervenzellen (Gehirn → Körper) werden über gelernte Gewichte zu Lenkung und Gas. |
| **Hinzugefügt: Lernen mit Dopamin** | „Gefahr links/rechts“ (wie PPL1-Dopaminzellen) bringt der Lenkung bei, wegzusteuern; „Vorankommen“ (wie PAM-Dopaminzellen) belohnt Gasgeben. |
| **Deutung** | „Was denkt die Fliege?“ ist unsere Interpretation, keine echten Gedanken. |

Ohne Gehirnaktivität bewegt sich das Auto nicht: Das lässt sich live zeigen („Ganzes Gehirn“ ausschalten).

## Einrichten (einmalig)

Benötigt: Windows, [Node.js](https://nodejs.org) ab Version 22, BeamNG.drive. Python 3 mit numpy nur für die Datenaufbereitung.

```bat
python -m venv .venv
.venv\Scripts\python -m pip install -r prep\requirements.txt
.venv\Scripts\python prep\fetch_data.py
.venv\Scripts\python prep\build_data.py
.venv\Scripts\python prep\build_roles.py
node brain\tools\install-mod.mjs
```

`fetch_data.py` lädt die FlyWire-Tabellen (ca. 200 MB, ohne Konto) nach `data/raw/`. `install-mod.mjs` kopiert den Mod nach `%LOCALAPPDATA%\BeamNG\BeamNG.drive\current\mods\unpacked\flybrain`.

## Vorführen

1. `Start.bat` doppelklicken – das Dashboard öffnet sich im Browser.
2. BeamNG starten, eine Karte mit Straße laden (z. B. *Driver Training*), ein kleines Auto wählen und auf die Straße stellen.
3. Im Dashboard **Startpunkt setzen**, dann **Fliege übernimmt**.
4. Die Fliege fährt los, kommt anfangs schnell von der Straße ab und wird mit jeder Fahrt besser (Lernkurve).
5. Experimente: **Lernen aus**, **Dopamin aus**, **Gehirnregion ausschalten**, **Erfahrene Fliege laden**.

Ohne BeamNG ausprobieren: `node brain\tools\fake-beamng.mjs` startet eine einfache 2D-Teststrecke, die wie BeamNG mit dem Gehirn spricht.

## Wenn etwas nicht geht

- **„BeamNG getrennt“** – Spiel pausiert, im Menü oder Mod nicht installiert. In BeamNG unter *Mods* prüfen, ob `flybrain` aktiv ist.
- **Zeitlupe** – Der Laptop schafft das ganze Gehirn nicht in Echtzeit; das Spiel wird dann automatisch langsamer, damit die Fliege mitkommt. Netzteil anschließen und andere Programme schließen hilft.
- **Windows-Firewall fragt nach** – alles läuft nur lokal (127.0.0.1); Zugriff erlauben ist ungefährlich.

## Aufbau

```
brain/        Gehirn-Prozess (Node): Simulation, Sinne, Lernen, Server
dashboard/    Live-Anzeige im Browser
beamng-mod/   BeamNG-Mod (Lua)
prep/         Datenaufbereitung (Python)
memories/     gespeicherte Fliegen
docs/         Design, Plan, Machbarkeitstest
```

Tests: `npm test` (Node) und `python -m pytest tests` (Python).

## Quellen

- Dorkenwald et al. 2024, *Nature* – FlyWire-Connectom des ganzen Gehirns
- Schlegel et al. 2024, *Nature* – Zelltypen
- Shiu et al. 2024, *Nature* – Rechenmodell des Fliegenhirns (LIF)
- Eckstein et al. 2024, *Cell* – Botenstoff-Vorhersagen
- FlyWire-Daten: [codex.flywire.ai](https://codex.flywire.ai), Lizenz CC BY 4.0
