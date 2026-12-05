import { toDay, toISO } from "./cycle.js";

export function shiftCalendarDate(day, months) {
  if (!Number.isInteger(day) || !Number.isInteger(months)) return null;

  const date = new Date(`${toISO(day)}T00:00:00.000Z`);
  const dayOfMonth = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);

  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(dayOfMonth, lastDay));
  return toDay(date.toISOString().slice(0, 10));
}
