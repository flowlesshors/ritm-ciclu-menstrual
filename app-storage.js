export function readAppData(key, defaults, getStorage = () => localStorage) {
  try {
    const saved = JSON.parse(getStorage().getItem(key) ?? "null");
    if (saved && Array.isArray(saved.periods) && saved.journal && saved.preferences) {
      const base = defaults();
      return {
        ...base,
        ...saved,
        preferences: {
          ...base.preferences,
          ...saved.preferences,
          reminders: { ...base.preferences.reminders, ...saved.preferences.reminders },
        },
      };
    }
  } catch {
    // A first run and unavailable storage both open an empty calendar.
  }
  return defaults();
}

export function writeAppData(key, next, getStorage = () => localStorage) {
  try {
    getStorage().setItem(key, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}
