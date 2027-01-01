// How much one account may ask of its store and keep in it, so one account cannot fill our servers or run up our bill (security review, 31 Dec 2026).
// Invariants: counted in the account's own object, and only for the writer and an allowed phone, so nobody else signed in to the account can use up their allowance;
// each of the two has its own; a full database still answers reads and applies deletes; a request that only deletes, and taking a phone's view away, are never counted.
// Design: the minute is kept in memory (it may start again when the object does), the day in the database. Guard: test/unit/api/store-limits.test.js.
// The numbers stand well over a heavy honest day (31 Dec 2026, read from the apps). The computer pushes 45 s after a change and every 15 minutes, one to three requests each: about 6,000 on a day
// of changes without pause, plus one request a file at the first upload (up to 2,000). A phone looks every 20 s while its screen is in front: 4,320 a day at most, counted for each phone by itself.
export const LIMITS = {computer: {perMinute: 600, perDay: 20_000}, device: {perMinute: 600, perDay: 20_000}, run: {perMinute: 600, perDay: 20_000}, phone: {perMinute: 60, perDay: 10_000}, databaseBytes: 200 * 1024 * 1024, files: 2000, fileBytes: 2048 * 1024 * 1024};

/** Counts one request of `who`: 'computer', 'device:<id>' or 'phone:<id>'. -> seconds to wait when it is over a limit, else 0. `minutes`: the object's own map. */
export function overLimit(storage, minutes, who, now = Date.now()) {
  const {perMinute, perDay} = LIMITS[who.split(':')[0]];
  const minute = Math.floor(now / 60_000), held = minutes.get(who), here = held?.minute === minute ? held : {minute, n: 0};
  minutes.set(who, here);
  if (++here.n > perMinute) return 60 - Math.floor(now / 1000) % 60;
  const today = new Date(now).toISOString().slice(0, 10);
  storage.sql.exec("DELETE FROM meta WHERE name LIKE 'requests:%' AND substr(name, -10) != ?", today);
  const [row] = storage.sql.exec('INSERT INTO meta (name, value) VALUES (?, 1) ON CONFLICT (name) DO UPDATE SET value = value + 1 RETURNING value', `requests:${who}:${today}`).toArray();
  return row.value > perDay ? 86400 - Math.floor(now / 1000) % 86400 : 0;
}

/** Whether the database takes nothing more. */
export const databaseFull = storage => (storage.sql.databaseSize ?? 0) >= LIMITS.databaseBytes;
