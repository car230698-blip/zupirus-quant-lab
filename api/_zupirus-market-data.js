const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

export function normalizeMarketNumber(input) {
  if (typeof input !== 'number' && (typeof input !== 'string' || !input.trim())) return null;
  const value = Number(input);
  return Number.isFinite(value) ? value : null;
}

export function getEcbChangePct(rate, delta) {
  const current = normalizeMarketNumber(rate);
  const change = normalizeMarketNumber(delta);
  // The seeder also publishes zero when it has no previous observation.
  if (current === null || current <= 0 || change === null || change === 0) return null;
  const previous = current - change;
  return previous > 0 ? normalizeMarketNumber(change / previous * 100) : null;
}

function asIsoDay(input) {
  if (typeof input !== 'string' || !ISO_DAY.test(input)) return null;
  const ms = Date.parse(input);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === input ? input : null;
}

// Preserve day-only precision for daily observations. Actual instants are UTC ISO strings.
export function asIsoTimestamp(input) {
  if (typeof input === 'string') {
    const iso = input.trim();
    if (ISO_DAY.test(iso)) return asIsoDay(iso);
    if (ISO_INSTANT.test(iso) && asIsoDay(iso.slice(0, 10))) {
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    }
  }
  const number = normalizeMarketNumber(input);
  if (number === null || number <= 0) return null;
  const ms = number < 100_000_000_000 ? number * 1000 : number;
  return Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : null;
}

export function eventReleaseTimestamp(event) {
  const release = asIsoTimestamp(event?.releaseAt);
  if (release && ISO_INSTANT.test(release)) return Date.parse(release);

  const date = asIsoDay(event?.date);
  if (!date || typeof event?.time !== 'string') return null;
  const instant = asIsoTimestamp(`${date}T${event.time}`);
  return instant ? Date.parse(instant) : null;
}

export function getCalendarEventDate(event) {
  const date = asIsoDay(event?.date);
  if (date) return date;
  const release = eventReleaseTimestamp(event);
  return release === null ? null : new Date(release).toISOString().slice(0, 10);
}

export function extractQuotesArray(raw) {
  if (Array.isArray(raw)) return raw;
  for (const key of ['quotes', 'items', 'coins', 'data']) {
    if (Array.isArray(raw?.[key])) return raw[key];
  }
  return [];
}
