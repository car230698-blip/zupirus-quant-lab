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

export function quoteObservedAt(quote) {
  return [quote.priceAt, quote.asOf, quote.regularMarketTime, quote.lastTradeAt, quote.last_updated,
    quote.observationDate, quote.date].map(asIsoTimestamp).find(Boolean) ?? null;
}

export function recentFredObservations(raw, nowMs, limit = 1) {
  const rows = raw?.series?.observations ?? raw?.observations;
  if (!Array.isArray(rows)) return [];
  const byDate = new Map();
  for (const row of rows) {
    const date = asIsoDay(row?.date);
    const value = normalizeMarketNumber(row?.value);
    if (date && Date.parse(date) <= nowMs && value !== null) byDate.set(date, value);
  }
  return [...byDate].sort(([a], [b]) => b.localeCompare(a)).slice(0, limit)
    .map(([date, value]) => ({ date, value }));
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

const IMPACT_LEVELS = new Map([
  ['high', 'high'], ['3', 'high'], ['red', 'high'],
  ['medium', 'medium'], ['2', 'medium'], ['orange', 'medium'],
  ['low', 'low'], ['1', 'low'], ['yellow', 'low'],
]);

export function getUpcomingMarketEvents(raw, nowMs, { limit = 3, recentReleaseWindowMs = 0 } = {}) {
  const events = Array.isArray(raw?.events) ? raw.events : [];
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const upcoming = [];

  for (const event of events) {
    const title = event?.event || event?.title;
    if (typeof title !== 'string' || !title.trim()) continue;
    const release = eventReleaseTimestamp(event);
    const timestamp = release === null ? null : new Date(release).toISOString();
    const date = getCalendarEventDate(event);
    const sortDate = timestamp?.slice(0, 10) ?? date;
    if (!date || (release === null ? date < today : release < nowMs - recentReleaseWindowMs)) continue;

    upcoming.push({
      sortDate,
      sortTime: release ?? Number.MAX_SAFE_INTEGER,
      value: {
        title: title.trim().slice(0, 80),
        country: String(event.country ?? '').trim().slice(0, 8),
        date,
        timestamp,
        precision: timestamp === null ? 'date' : 'instant',
        impact: IMPACT_LEVELS.get(String(event.impact ?? event.importance ?? '').trim().toLowerCase()) ?? null,
        estimate: event.estimate ?? '',
        previous: event.previous ?? '',
      },
    });
  }

  return upcoming.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || a.sortTime - b.sortTime)
    .slice(0, limit)
    .map(({ value }) => value);
}

export function extractQuotesArray(raw) {
  if (Array.isArray(raw)) return raw;
  for (const key of ['quotes', 'items', 'coins', 'data']) {
    if (Array.isArray(raw?.[key])) return raw[key];
  }
  return [];
}
