import { eventPlace, sunsetTime } from './sunset';

/** Minutes past midnight, so "within a minute" can be said. */
const minutes = (time: string | null) => {
  const [h, m] = (time ?? '').split(':').map(Number);
  return h * 60 + m;
};

describe('sunsetTime', () => {
  // From api.sunrise-sunset.org, asked for these days and places.
  it.each([
    ['Manila at midwinter', '2026-12-23', 14.5995, 120.9842, '17:33'],
    ['Manila at midsummer', '2026-06-21', 14.5995, 120.9842, '18:28'],
    ['Manila at the equinox', '2026-03-20', 14.5995, 120.9842, '18:07'],
    ['Cebu in January', '2027-01-14', 10.3157, 123.8854, '17:41'],
    ['Davao in September', '2026-09-23', 7.0731, 125.6128, '17:33'],
  ])('%s', (_, date, lat, lon, expected) => {
    expect(Math.abs(minutes(sunsetTime(date, lat, lon)) - minutes(expected))).toBeLessThanOrEqual(1);
  });

  it('is null where the sun does not set', () => {
    expect(sunsetTime('2026-06-21', 78, 15)).toBeNull();
  });

  it('is null for something that is not a date', () => {
    expect(sunsetTime('soon', 14, 121)).toBeNull();
  });
});

describe('eventPlace', () => {
  it.each([
    ['Tagaytay', /^Tagaytay/],
    ['San Agustin Church, Intramuros, Manila', /^Manila/],
    ['Shangri-La Mactan, Lapu-Lapu City, Cebu', /^Lapu-?Lapu/],
    ['Taal Vista Hotel, Tagaytay City, Cavite, Philippines', /^Tagaytay/],
  ])('reads the town out of %s', (location, town) => {
    expect(eventPlace(location)?.name).toMatch(town);
  });

  it('settles for the province when no town is named', () => {
    expect(eventPlace('Our farm, Bukidnon')?.name).toBe('Bukidnon');
  });

  it('is null for a venue on its own, and for nothing', () => {
    expect(eventPlace('The old studio')).toBeNull();
    expect(eventPlace('  ,  ')).toBeNull();
    expect(eventPlace(null)).toBeNull();
  });
});
