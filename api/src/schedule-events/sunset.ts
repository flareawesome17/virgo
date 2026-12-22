import { addressPlace, type AddressPlace } from '../discover/places';
import { locationKey } from '../hiring/locations';

/**
 * When the sun goes down on a shoot.
 *
 * Worked out rather than fetched: it is a page of arithmetic (NOAA's solar
 * calculator, good to a minute at Philippine latitudes), and a weather service
 * would be sent where and when somebody is working.
 */

/** Philippine time all year: no daylight saving. */
const UTC_OFFSET_MINUTES = 8 * 60;
/** The sun's own radius, plus how far the air bends it at the horizon. */
const HORIZON_ZENITH = 90.833;

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;

/**
 * "17:29" on a `YYYY-MM-DD`, in Philippine time. Null where the sun does not
 * set that day, which no place in our tables can be, but the arithmetic can.
 */
export function sunsetTime(date: string, latitude: number, longitude: number): string | null {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const midday = Date.UTC(y, m - 1, d, 12) - UTC_OFFSET_MINUTES * 60_000;
  if (Number.isNaN(midday)) return null;

  // Centuries since noon on 1 January 2000, which the terms below are fitted to.
  const t = (midday / 86_400_000 + 2440587.5 - 2451545) / 36525;

  const meanLongitude = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const meanAnomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const centre =
    Math.sin(rad(meanAnomaly)) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(rad(2 * meanAnomaly)) * (0.019993 - 0.000101 * t) +
    Math.sin(rad(3 * meanAnomaly)) * 0.000289;
  const node = rad(125.04 - 1934.136 * t);
  const apparentLongitude = meanLongitude + centre - 0.00569 - 0.00478 * Math.sin(node);
  const obliquity =
    23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(node);
  const declination = Math.asin(Math.sin(rad(obliquity)) * Math.sin(rad(apparentLongitude)));

  // The equation of time: how far a sundial is from a clock, in minutes.
  const y2 = Math.tan(rad(obliquity) / 2) ** 2;
  const l = rad(meanLongitude);
  const a = rad(meanAnomaly);
  const equationOfTime =
    4 *
    deg(
      y2 * Math.sin(2 * l) -
        2 * eccentricity * Math.sin(a) +
        4 * eccentricity * y2 * Math.sin(a) * Math.cos(2 * l) -
        0.5 * y2 * y2 * Math.sin(4 * l) -
        1.25 * eccentricity * eccentricity * Math.sin(2 * a),
    );

  const cosHourAngle =
    Math.cos(rad(HORIZON_ZENITH)) / (Math.cos(rad(latitude)) * Math.cos(declination)) -
    Math.tan(rad(latitude)) * Math.tan(declination);
  if (cosHourAngle < -1 || cosHourAngle > 1) return null;

  const minutes = Math.round(
    720 - 4 * longitude - equationOfTime + UTC_OFFSET_MINUTES + 4 * deg(Math.acos(cosHourAngle)),
  );
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
}

export interface EventPlace {
  /** "Tagaytay City", with no province: it goes under a time, on a phone. */
  name: string;
  latitude: number;
  longitude: number;
}

/**
 * The town an event's location names, or null when it names none we know.
 *
 * A location is whatever somebody typed: "San Agustin Church, Intramuros,
 * Manila". The town is nearly always near the end of it, so the parts are
 * tried from the back, each with the part after it as its province. A part
 * that only matches a province is kept until everything has been tried, in
 * case a town comes before it.
 */
export function eventPlace(location: string | null | undefined): EventPlace | null {
  const parts = (location ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(-5);
  let province: AddressPlace | null = null;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const at = addressPlace(parts[i], parts[i + 1]) ?? addressPlace(parts[i], null);
    if (!at) continue;
    if (at.precision === 'city') {
      // "Cebu" and "Cavite" are cities and provinces both. After a town of
      // that province they are the province: "Lapu-Lapu City, Cebu".
      const before = i > 0 ? addressPlace(parts[i - 1], parts[i]) : null;
      const itsTown =
        before?.precision === 'city' &&
        locationKey(before.place.split(',')[1] ?? '') === locationKey(parts[i]);
      return named(itsTown ? before : at);
    }
    province ??= at;
  }
  return province && named(province);
}

const named = (at: AddressPlace): EventPlace => ({
  name: at.place.split(',')[0].trim(),
  latitude: at.latitude,
  longitude: at.longitude,
});
