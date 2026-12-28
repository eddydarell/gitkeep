import type { WeatherKind, WeatherMode } from "./scene/world/Weather.js";

export interface WeatherLocation {
  name: string;
  latitude: number;
  longitude: number;
}

export interface HourlyForecast {
  time: string;
  kind: WeatherKind;
  temperature: number;
  precipitationProbability: number | null;
}

export interface DailyForecast {
  date: string;
  kind: WeatherKind;
  temperatureMax: number;
  temperatureMin: number;
  precipitationProbability: number | null;
}

export interface LiveWeather {
  kind: WeatherKind;
  intensity: number;
  cloudCover: number;
  temperature: number;
  windSpeed: number;
  thunderstorm: boolean;
  updatedAt: number;
  hourly: HourlyForecast[];
  daily: DailyForecast[];
}

export const WEATHER_KIND_LABEL: Record<WeatherKind, string> = {
  clear: "Clear skies",
  partlyCloudy: "Partly cloudy",
  overcast: "Overcast",
  mist: "Mist",
  fog: "Fog",
  drizzle: "Drizzle",
  rain: "Rain",
  snow: "Snow",
  hail: "Hail",
  thunderstorm: "Thunderstorm",
};

export function weatherStatusLabel(mode: WeatherMode, raining: boolean, kind: WeatherKind | null): string | null {
  if (!raining) return null;
  if (mode !== "live") return "Thunderstorm";
  return kind && ["drizzle", "rain", "hail", "thunderstorm"].includes(kind) ? WEATHER_KIND_LABEL[kind] : null;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function weatherKindForSymbol(code: number, cloudCover = 0): WeatherKind {
  if (code === 7) return "fog";
  if ([11, 21].includes(code)) return "thunderstorm";
  if ([8, 9, 10, 18, 19, 20].includes(code)) return "rain";
  if ([12, 13, 14, 15, 16, 17, 22, 23, 24, 25, 26, 27].includes(code)) return "snow";
  if ([3, 4, 5].includes(code)) return "partlyCloudy";
  if (code === 6) return "overcast";
  if (code === 1) return "clear";
  if (code === 2) return "partlyCloudy";
  return cloudCover >= 6 ? "overcast" : cloudCover >= 3 ? "partlyCloudy" : "clear";
}

function precipitationKind(code: number): WeatherKind | null {
  if ([1, 3].includes(code)) return "rain";
  if (code === 2) return "thunderstorm";
  if ([4, 8, 9, 10].includes(code)) return "hail";
  if ([5, 6, 7].includes(code)) return "snow";
  if ([11, 12].includes(code)) return "drizzle";
  return null;
}

function weatherKindForPoint(data: Record<string, unknown>): WeatherKind {
  const precipitation = finiteNumber(data.precipitation_amount_mean) ? data.precipitation_amount_mean : 0;
  const probability = finiteNumber(data.probability_of_precipitation) ? data.probability_of_precipitation : 0;
  const type = data.predominant_precipitation_type_at_surface;
  if (finiteNumber(type) && type > 0 && (precipitation > 0 || probability >= 50)) {
    const kind = precipitationKind(type);
    if (kind) return kind;
  }
  const symbol = data.symbol_code;
  const cloudCover = finiteNumber(data.cloud_area_fraction) ? data.cloud_area_fraction : 0;
  return weatherKindForSymbol(finiteNumber(symbol) ? symbol : 0, cloudCover);
}

interface ForecastPoint {
  time: string;
  data: Record<string, unknown>;
}

function forecastPoints(value: unknown): ForecastPoint[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): ForecastPoint[] => {
    if (!isRecord(entry) || typeof entry.time !== "string" || !isRecord(entry.data)) return [];
    return [{ time: entry.time, data: entry.data }];
  });
}

function precipitationProbability(data: Record<string, unknown>): number | null {
  const value = data.probability_of_precipitation;
  return finiteNumber(value) ? Math.min(100, Math.max(0, value)) : null;
}

function hourlyForecast(points: ForecastPoint[]): HourlyForecast[] {
  return points.slice(0, 24).flatMap(({ time, data }) => {
    const temperature = data.air_temperature;
    if (!finiteNumber(temperature)) return [];
    return [{ time, kind: weatherKindForPoint(data), temperature, precipitationProbability: precipitationProbability(data) }];
  });
}

function localDateKey(time: string): string | null {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dailyForecast(points: ForecastPoint[]): DailyForecast[] {
  const byDate = new Map<string, ForecastPoint[]>();
  for (const point of points) {
    const date = localDateKey(point.time);
    if (!date || !finiteNumber(point.data.air_temperature)) continue;
    byDate.set(date, [...(byDate.get(date) ?? []), point]);
  }
  return [...byDate.entries()].slice(0, 7).map(([date, entries]) => {
    const temperatures = entries.map(({ data }) => data.air_temperature).filter(finiteNumber);
    const representative = entries.reduce((best, point) => {
      const score = (finiteNumber(point.data.precipitation_amount_mean) && point.data.precipitation_amount_mean > 0 ? 101 : 0) +
        (finiteNumber(point.data.probability_of_precipitation) ? point.data.probability_of_precipitation : 0);
      const bestScore = (finiteNumber(best.data.precipitation_amount_mean) && best.data.precipitation_amount_mean > 0 ? 101 : 0) +
        (finiteNumber(best.data.probability_of_precipitation) ? best.data.probability_of_precipitation : 0);
      return score > bestScore ? point : best;
    });
    const probabilities = entries.map(({ data }) => precipitationProbability(data)).filter(finiteNumber);
    return {
      date,
      kind: weatherKindForPoint(representative.data),
      temperatureMax: Math.max(...temperatures),
      temperatureMin: Math.min(...temperatures),
      precipitationProbability: probabilities.length ? Math.max(...probabilities) : null,
    };
  });
}

export async function fetchLiveWeather(location: WeatherLocation, signal: AbortSignal): Promise<LiveWeather> {
  const parameters = [
    "air_temperature",
    "wind_speed",
    "cloud_area_fraction",
    "symbol_code",
    "predominant_precipitation_type_at_surface",
    "precipitation_amount_mean",
    "probability_of_precipitation",
  ].join(",");
  const response = await fetch(
    `https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/${location.longitude.toFixed(6)}/lat/${location.latitude.toFixed(6)}/data.json?parameters=${parameters}`,
    { signal },
  );
  if (response.status === 400) throw new Error("SMHI forecast data is not available for this location.");
  if (!response.ok) throw new Error("Could not fetch the SMHI forecast");

  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error("SMHI forecast response was incomplete");
  const points = forecastPoints(body.timeSeries);
  const currentPoint = points.find(({ data }) =>
    finiteNumber(data.air_temperature) && finiteNumber(data.wind_speed) &&
    finiteNumber(data.cloud_area_fraction) && data.cloud_area_fraction >= 0 && data.cloud_area_fraction <= 8,
  );
  if (!currentPoint) throw new Error("SMHI forecast response was incomplete");

  const { data } = currentPoint;
  const temperature = data.air_temperature;
  const windSpeed = data.wind_speed;
  const cloudOctas = data.cloud_area_fraction;
  if (!finiteNumber(temperature) || !finiteNumber(windSpeed) || !finiteNumber(cloudOctas)) {
    throw new Error("SMHI forecast response was invalid");
  }
  const precipitation = finiteNumber(data.precipitation_amount_mean) ? Math.max(0, data.precipitation_amount_mean) : 0;
  const kind = weatherKindForPoint(data);
  const baseIntensity = kind === "drizzle" ? 0.35 : ["rain", "hail", "thunderstorm", "snow"].includes(kind) ? 0.65 : 0;
  const symbol = finiteNumber(data.symbol_code) ? data.symbol_code : 0;
  const precipitationType = data.predominant_precipitation_type_at_surface;
  const updatedAt = typeof body.createdTime === "string" ? Date.parse(body.createdTime) : NaN;

  return {
    kind,
    intensity: Math.min(1, Math.max(baseIntensity, precipitation / 5)),
    cloudCover: Math.min(1, cloudOctas / 8),
    temperature,
    windSpeed: windSpeed * 3.6,
    thunderstorm: symbol === 11 || symbol === 21 || precipitationType === 2,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    hourly: hourlyForecast(points),
    daily: dailyForecast(points),
  };
}

export async function searchWeatherLocations(query: string, signal: AbortSignal): Promise<WeatherLocation[]> {
  const name = query.trim();
  if (name.length < 2) throw new Error("Enter at least two characters to search");
  const params = new URLSearchParams({
    q: name,
    limit: "5",
    lang: "en",
    bbox: "-8.541278,52.500440,37.848053,70.740996",
  });
  const response = await fetch(`https://photon.komoot.io/api/?${params}`, { signal });
  if (!response.ok) throw new Error("Could not search for that location");
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.features)) return [];
  const locations = body.features.flatMap((feature): WeatherLocation[] => {
    if (!isRecord(feature) || !isRecord(feature.geometry) || !Array.isArray(feature.geometry.coordinates) ||
      !isRecord(feature.properties)) return [];
    if (feature.properties.type === "house" || feature.properties.type === "street") return [];
    const [longitude, latitude] = feature.geometry.coordinates;
    if (!finiteNumber(latitude) || latitude < 52.50044 || latitude > 70.740996 ||
      !finiteNumber(longitude) || longitude < -8.541278 || longitude > 37.848053) return [];
    const placeName = [feature.properties.name, feature.properties.city, feature.properties.town]
      .find((part): part is string => typeof part === "string" && part.length > 0);
    if (!placeName) return [];
    const region = feature.properties.state ?? feature.properties.county;
    const details = [region, feature.properties.country]
      .filter((part): part is string => typeof part === "string" && part.length > 0 && part !== placeName);
    return [{ name: [placeName, ...details].join(", "), latitude, longitude }];
  });
  return locations.filter((location, index) =>
    locations.findIndex((other) => other.latitude === location.latitude && other.longitude === location.longitude) === index,
  );
}
