import { test } from "node:test";
import assert from "node:assert/strict";
import { ThoughtPicker } from "../dashboard/thoughts.js";

const calm = { driving: true, ended: null, obstacle: 40, danger: 0, steer: 0, rewardAvg: 0 };

test("something close ahead", () => {
  const p = new ThoughtPicker();
  assert.equal(p.pick({ ...calm, obstacle: 6 }, 0), "Da ist etwas vor mir!");
});

test("edge danger names the side and the way out", () => {
  assert.equal(new ThoughtPicker().pick({ ...calm, danger: 0.7 }, 0), "Rechts wird es eng – nach links!");
  assert.equal(new ThoughtPicker().pick({ ...calm, danger: -0.7 }, 0), "Links wird es eng – nach rechts!");
});

test("steering and a good streak", () => {
  assert.equal(new ThoughtPicker().pick({ ...calm, steer: -0.5 }, 0), "Ich lenke nach links.");
  assert.equal(new ThoughtPicker().pick({ ...calm, steer: 0.5 }, 0), "Ich lenke nach rechts.");
  assert.equal(new ThoughtPicker().pick({ ...calm, rewardAvg: 0.05 }, 0), "Das läuft gut.");
});

test("calm and not driving", () => {
  assert.equal(new ThoughtPicker().pick(calm, 0), "Ruhig geradeaus.");
  assert.equal(new ThoughtPicker().pick({ ...calm, driving: false }, 0), "Ich schaue nur zu – du fährst.");
});

test("end of a run shows immediately", () => {
  const p = new ThoughtPicker();
  p.pick(calm, 0);
  assert.equal(p.pick({ ...calm, ended: "offroad" }, 0.5), "Oh – von der Straße abgekommen.");
  assert.equal(new ThoughtPicker().pick({ ...calm, ended: "crash" }, 0), "Autsch – gegen ein Hindernis!");
});

test("a thought stays at least 2 s", () => {
  const p = new ThoughtPicker();
  assert.equal(p.pick(calm, 0), "Ruhig geradeaus.");
  assert.equal(p.pick({ ...calm, steer: 0.6 }, 1), "Ruhig geradeaus.");
  assert.equal(p.pick({ ...calm, steer: 0.6 }, 2.1), "Ich lenke nach rechts.");
});
