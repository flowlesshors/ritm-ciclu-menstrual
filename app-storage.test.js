import assert from "node:assert/strict";
import test from "node:test";
import { readAppData, writeAppData } from "./app-storage.js";

const defaults = () => ({
  periods: [],
  journal: {},
  preferences: {
    usualCycleDays: null,
    usualBleedingDays: null,
    reminders: { period: true, fertile: false },
  },
});

test("saves cycle durations and restores them after reload", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const saved = {
    ...defaults(),
    preferences: {
      ...defaults().preferences,
      usualCycleDays: 32,
      usualBleedingDays: 6,
      reminders: { period: false },
    },
  };

  assert.equal(writeAppData("ritm-web.v1", saved, () => storage), true);

  const reloaded = readAppData("ritm-web.v1", defaults, () => storage);
  assert.equal(reloaded.preferences.usualCycleDays, 32);
  assert.equal(reloaded.preferences.usualBleedingDays, 6);
  assert.deepEqual(reloaded.preferences.reminders, { period: false, fertile: false });
});
