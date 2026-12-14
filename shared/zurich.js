// The owner's day and hour (Europe/Zurich, summer time included), for anything that happens "once a day" or "at 10".
const DAY = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit'});
const HOUR = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Zurich', hour: '2-digit', hour12: false});
/** A moment -> its day, '2026-12-15'. */
export const zurichDay = date => DAY.format(date);
/** A moment -> its hour, 0-23. */
export const zurichHour = date => Number(HOUR.format(date)) % 24;
/** A day moved by `days`: ('2026-12-31', 1) -> '2027-01-01'. */
export const dayPlus = (day, days) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
