// "Was denkt die Fliege?" – OUR INTERPRETATION of what is going on, not real
// thoughts. Built from what the fly senses, what it does and its dopamine.
export const CAPTION = "Interpretation, keine echten Gedanken";
const MIN_SHOW_SEC = 2;

const END_TEXT = {
  offroad: "Oh – von der Straße abgekommen.",
  crash: "Autsch – gegen ein Hindernis!",
  stuck: "Ich stehe fest.",
  timeout: "Zwei Minuten geschafft!",
};

function thoughtFor(s) {
  if (!s.driving) return "Ich schaue nur zu – du fährst.";
  if (s.obstacle < 12) return "Da ist etwas vor mir!";
  if (s.danger > 0.4) return "Rechts wird es eng – nach links!";
  if (s.danger < -0.4) return "Links wird es eng – nach rechts!";
  if (s.steer < -0.3) return "Ich lenke nach links.";
  if (s.steer > 0.3) return "Ich lenke nach rechts.";
  if (s.rewardAvg > 0.02) return "Das läuft gut.";
  return "Ruhig geradeaus.";
}

export class ThoughtPicker {
  constructor() { this.text = null; this.since = -Infinity; }

  /** s: {driving, ended, obstacle, danger, steer, rewardAvg}; nowSec: clock */
  pick(s, nowSec) {
    if (s.ended && END_TEXT[s.ended]) { this.text = END_TEXT[s.ended]; this.since = nowSec; return this.text; }
    const next = thoughtFor(s);
    if (this.text === null || (next !== this.text && nowSec - this.since >= MIN_SHOW_SEC)) {
      this.text = next; this.since = nowSec;
    }
    return this.text;
  }
}
