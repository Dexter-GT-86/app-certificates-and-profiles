'use strict';

// All timestamps are stored in UTC (ISO-8601). Everything the user sees is
// rendered in the tenant's IANA timezone. Because tenants sit in different
// zones and some observe DST, we never store a fixed UTC offset: the local
// representation is recomputed from the IANA zone for the given instant.

const formatters = new Map();

function formatterFor(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    // Throws RangeError for an invalid IANA zone; callers validate at write time.
    f.format(new Date(0));
    formatters.set(timeZone, f);
  }
  return f;
}

function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.length === 0) return false;
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/**
 * Convert a UTC instant into the tenant-local calendar representation.
 * @returns {{date: string, time: string, ts: string, offsetMinutes: number}}
 *   date: YYYY-MM-DD, time: HH:mm:ss, ts: 'YYYY-MM-DD HH:mm:ss' (sortable)
 */
function toLocal(instant, timeZone) {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid instant: ${instant}`);
  const parts = formatterFor(timeZone).formatToParts(d);
  const pick = (type) => parts.find((p) => p.type === type).value;
  const date = `${pick('year')}-${pick('month')}-${pick('day')}`;
  const time = `${pick('hour')}:${pick('minute')}:${pick('second')}`;
  // Offset derived from the rendered wall clock, so DST is handled per instant.
  const asUtc = Date.UTC(
    Number(pick('year')),
    Number(pick('month')) - 1,
    Number(pick('day')),
    Number(pick('hour')),
    Number(pick('minute')),
    Number(pick('second')),
  );
  const offsetMinutes = Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  return { date, time, ts: `${date} ${time}`, offsetMinutes };
}

module.exports = { toLocal, isValidTimeZone };
