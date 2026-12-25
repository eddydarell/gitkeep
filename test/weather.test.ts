import assert from "node:assert/strict";
import test from "node:test";
import { fetchLiveWeather, liveWeatherFromCurrent, searchWeatherLocations, weatherKindForCode } from "../src/weather.js";

test("Open-Meteo weather codes map to visible village conditions", () => {
  const cases: Array<[number, string]> = [
    [0, "clear"], [1, "partlyCloudy"], [3, "overcast"], [45, "mist"], [48, "fog"],
    [51, "drizzle"], [63, "rain"], [67, "hail"], [73, "snow"], [95, "thunderstorm"], [99, "hail"],
  ];
  for (const [code, kind] of cases) assert.equal(weatherKindForCode(code), kind, `weather code ${code}`);
});

test("live weather clamps intensity and cloud cover, and preserves thunderstorm hail", () => {
  const report = liveWeatherFromCurrent({
    weather_code: 96,
    cloud_cover: 120,
    precipitation: 8,
    temperature_2m: 4.5,
    wind_speed_10m: 22,
  }, 1234);
  assert.equal(report.kind, "hail");
  assert.equal(report.intensity, 1);
  assert.equal(report.cloudCover, 1);
  assert.equal(report.thunderstorm, true);
  assert.equal(report.temperature, 4.5);
  assert.equal(report.updatedAt, 1234);
});

test("location search keeps valid coordinates and discards malformed geocoding results", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    assert.match(String(input), /geocoding-api\.open-meteo\.com/);
    assert.match(String(input), /name=Vancouver/);
    return {
      ok: true,
      json: async () => ({ results: [
        { name: "Vancouver", admin1: "British Columbia", country: "Canada", latitude: 49.28, longitude: -123.12 },
        { name: "Nowhere", latitude: 120, longitude: 0 },
      ] }),
    } as Response;
  }) as typeof fetch;
  try {
    assert.deepEqual(await searchWeatherLocations(" Vancouver ", new AbortController().signal), [
      { name: "Vancouver, British Columbia, Canada", latitude: 49.28, longitude: -123.12 },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("weather fetch requests current, hourly and daily conditions and maps the API response", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "api.open-meteo.com");
    assert.equal(url.searchParams.get("latitude"), "47.6");
    assert.equal(url.searchParams.get("temperature_unit"), "celsius");
    assert.equal(url.searchParams.get("forecast_hours"), "24");
    assert.equal(url.searchParams.get("forecast_days"), "7");
    return {
      ok: true,
      json: async () => ({
        current: { weather_code: 48, cloud_cover: 100, precipitation: 0, temperature_2m: 2, wind_speed_10m: 8 },
        hourly: {
          time: ["2026-06-03T14:00", "2026-06-03T15:00", "2026-06-03T16:00"],
          weather_code: [0, 61, 3],
          temperature_2m: [12.4, 11, 10],
          precipitation_probability: [0, 135, null],
        },
        daily: {
          time: ["2026-06-03", "2026-06-04", "2026-06-05"],
          weather_code: [1, 71, 3],
          temperature_2m_max: [17, 13, 15],
          temperature_2m_min: [8, 5, 7],
          precipitation_probability_max: [20, 75, null],
        },
      }),
    } as Response;
  }) as typeof fetch;
  try {
    const weather = await fetchLiveWeather({ name: "Seattle", latitude: 47.6, longitude: -122.3 }, new AbortController().signal);
    assert.equal(weather.kind, "fog");
    assert.equal(weather.cloudCover, 1);
    assert.equal(weather.temperature, 2);
    assert.equal(weather.windSpeed, 8);
    assert.deepEqual(weather.hourly, [
      { time: "2026-06-03T14:00", kind: "clear", temperature: 12.4, precipitationProbability: 0 },
      { time: "2026-06-03T15:00", kind: "rain", temperature: 11, precipitationProbability: 100 },
      { time: "2026-06-03T16:00", kind: "overcast", temperature: 10, precipitationProbability: null },
    ]);
    assert.deepEqual(weather.daily, [
      { date: "2026-06-03", kind: "partlyCloudy", temperatureMax: 17, temperatureMin: 8, precipitationProbability: 20 },
      { date: "2026-06-04", kind: "snow", temperatureMax: 13, temperatureMin: 5, precipitationProbability: 75 },
      { date: "2026-06-05", kind: "overcast", temperatureMax: 15, temperatureMin: 7, precipitationProbability: null },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
