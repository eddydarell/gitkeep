import assert from "node:assert/strict";
import test from "node:test";
import { fetchLiveWeather, searchWeatherLocations, weatherStatusLabel } from "../src/weather.js";

test("live village status describes current precipitation instead of calling drizzle a thunderstorm", () => {
  assert.equal(weatherStatusLabel("live", true, "drizzle"), "Drizzle");
  assert.equal(weatherStatusLabel("live", true, "rain"), "Rain");
  assert.equal(weatherStatusLabel("live", true, "thunderstorm"), "Thunderstorm");
  assert.equal(weatherStatusLabel("live", true, "clear"), null);
  assert.equal(weatherStatusLabel("live", false, "drizzle"), null);
  assert.equal(weatherStatusLabel("rain", true, null), "Thunderstorm");
});

test("location search uses Photon and keeps only valid places inside SMHI forecast coverage", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "photon.komoot.io");
    assert.equal(url.searchParams.get("q"), "Järvsö");
    assert.equal(url.searchParams.get("bbox"), "-8.541278,52.500440,37.848053,70.740996");
    return {
      ok: true,
      json: async () => ({ features: [
        {
          geometry: { coordinates: [16.17, 61.72] },
          properties: { type: "city", name: "Järvsö", county: "Gävleborg County", country: "Sweden" },
        },
        {
          geometry: { coordinates: [-123.12, 49.28] },
          properties: { type: "city", name: "Vancouver", state: "British Columbia", country: "Canada" },
        },
        { geometry: { coordinates: [0, 120] }, properties: { type: "city", name: "Invalid" } },
        { geometry: { coordinates: [16.17, 61.72] }, properties: { type: "house", name: "Järvsö station" } },
      ] }),
    } as Response;
  }) as typeof fetch;
  try {
    assert.deepEqual(await searchWeatherLocations(" Järvsö ", new AbortController().signal), [
      { name: "Järvsö, Gävleborg County, Sweden", latitude: 61.72, longitude: 16.17 },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SMHI forecast maps current conditions, hourly forecasts, and daily summaries", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "opendata-download-metfcst.smhi.se");
    assert.match(url.pathname, /\/lon\/16\.170000\/lat\/61\.720000\/data\.json$/);
    assert.match(url.searchParams.get("parameters") ?? "", /predominant_precipitation_type_at_surface/);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        createdTime: "2026-06-03T13:00:00Z",
        timeSeries: [
          {
            time: "2026-06-03T14:00:00Z",
            data: {
              air_temperature: 12.4, wind_speed: 3, cloud_area_fraction: 8, symbol_code: 19,
              predominant_precipitation_type_at_surface: 11, precipitation_amount_mean: 0.5,
              probability_of_precipitation: 100,
            },
          },
          {
            time: "2026-06-03T15:00:00Z",
            data: {
              air_temperature: 11, wind_speed: 2, cloud_area_fraction: 0, symbol_code: 1,
              predominant_precipitation_type_at_surface: 0, precipitation_amount_mean: 0,
              probability_of_precipitation: 0,
            },
          },
          {
            time: "2026-06-04T14:00:00Z",
            data: {
              air_temperature: 13, wind_speed: 1, cloud_area_fraction: 8, symbol_code: 25,
              predominant_precipitation_type_at_surface: 5, precipitation_amount_mean: 0.4,
              probability_of_precipitation: 75,
            },
          },
          {
            time: "2026-06-05T14:00:00Z",
            data: {
              air_temperature: 15, wind_speed: 1, cloud_area_fraction: 7, symbol_code: 6,
              predominant_precipitation_type_at_surface: 0, precipitation_amount_mean: 0,
            },
          },
        ],
      }),
    } as Response;
  }) as typeof fetch;
  try {
    const weather = await fetchLiveWeather(
      { name: "Järvsö", latitude: 61.72, longitude: 16.17 },
      new AbortController().signal,
    );
    assert.equal(weather.kind, "drizzle");
    assert.equal(weather.intensity, 0.35);
    assert.equal(weather.cloudCover, 1);
    assert.equal(weather.temperature, 12.4);
    assert.equal(weather.windSpeed, 10.8);
    assert.equal(weather.thunderstorm, false);
    assert.equal(weather.updatedAt, Date.parse("2026-06-03T13:00:00Z"));
    assert.deepEqual(weather.hourly, [
      { time: "2026-06-03T14:00:00Z", kind: "drizzle", temperature: 12.4, precipitationProbability: 100 },
      { time: "2026-06-03T15:00:00Z", kind: "clear", temperature: 11, precipitationProbability: 0 },
      { time: "2026-06-04T14:00:00Z", kind: "snow", temperature: 13, precipitationProbability: 75 },
      { time: "2026-06-05T14:00:00Z", kind: "overcast", temperature: 15, precipitationProbability: null },
    ]);
    assert.deepEqual(weather.daily, [
      { date: "2026-06-03", kind: "drizzle", temperatureMax: 12.4, temperatureMin: 11, precipitationProbability: 100 },
      { date: "2026-06-04", kind: "snow", temperatureMax: 13, temperatureMin: 13, precipitationProbability: 75 },
      { date: "2026-06-05", kind: "overcast", temperatureMax: 15, temperatureMin: 15, precipitationProbability: null },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
