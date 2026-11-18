# Machbarkeitstest: Erreicht das Sehen die Bewegungs-Nervenzellen?

Frage: Wenn das linke bzw. rechte „Auge“ gereizt wird – kommt das bei den absteigenden Nervenzellen (DNs, Gehirn → Körper) an, und zwar links und rechts verschieden? Und beruhigt sich das Gehirn wieder, wenn der Reiz aufhört?

Werkzeug: `node brain/tools/feasibility.mjs` (3 s Reiz pro Bedingung, Seeds 1–3, Laptop Ryzen 7).

## Ergebnisse

| Eingang | DN-Spikes/s | links/rechts verschiedene DN-Typen | beruhigt sich danach? |
|---|---|---|---|
| Lichtsinneszellen R1–R8, 150 Hz | 0 | 0 | ja |
| Lamina L1–L5, 100 Hz | 26–84 | 2 | ja |
| Medulla Mi1+Tm3, 20–30 Hz | 15–140 | 1 | ja |
| Medulla Mi1+Tm3, ≥ 40 Hz | 2.700–10.000 | 10–22 | **nein** – ~70.000 Spikes/s bleiben dauerhaft |
| Medulla Mi1+Tm3, 100 Hz **+ Ermüdung** | 230–630 | 8–15 (u. a. DNa01, DNa04, DNa06, DNb01, DNb05) | **ja** (0 Spikes) |

## Was das bedeutet

1. **Die Lichtsinneszellen sind in den Daten kaum verbunden** (im Schnitt 1,4 ausgehende Verbindungen): Die Lamina, die erste Station hinter dem Auge, ist in FlyWire nur teilweise rekonstruiert. Deshalb geht das Seh-Signal bei uns an Mi1/Tm3 in der Medulla hinein.
2. **Ohne Ermüdung gibt es nur „zu wenig“ oder „alles“.** Schwacher Reiz erreicht die Bewegungszellen kaum; starker Reiz kippt das ganze Modell in einen Zustand, in dem es für immer weiterfeuert (wie schon bei „Fliegenhirn hört Musik“ beobachtet).
3. **Mit Ermüdung** (jede Zelle wird nach einem Spike für ~0,2 s etwas schwerer erregbar – das tun echte Nervenzellen) erreicht das Seh-Signal die Bewegungszellen seitenabhängig und das Gehirn beruhigt sich zuverlässig.

→ Für die Biologie-Frage: Der Schaltplan allein reicht nicht. Eigenschaften der Zellen selbst (wie Ermüdung) stehen nicht im Connectom, sind aber nötig, damit das Gehirn funktioniert.

Geschwindigkeit: mit vollem Seh-Reiz rechnet der Laptop ca. 50 % Echtzeit. Das Spiel läuft dann automatisch in Zeitlupe.
