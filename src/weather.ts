import type { WeatherKind } from "./scene/world/Weather.js";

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

export function weatherKindForCode(code: number, cloudCover = 0): WeatherKind {
  if ([45, 48].includes(code)) return code === 45 ? "mist" : "fog";
  if ([51, 53, 55].includes(code)) return "drizzle";
  if ([56, 57, 66, 67, 96, 99].includes(code)) return "hail";
  if ([61, 63, 65, 80, 81, 82].includes(code)) return "rain";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "snow";
  if (code === 95) return "thunderstorm";
  if (code === 0) return "clear";
  if (code === 1 || code === 2) return "partlyCloudy";
  if (code === 3) return "overcast";
  return cloudCover >= 80 ? "overcast" : cloudCover >= 35 ? "partlyCloudy" : "clear";
}

export function liveWeatherFromCurrent(current: {
  weather_code: number;
  cloud_cover: number;
  precipitation: number;
  temperature_2m: number;
  wind_speed_10m: number;
}, updatedAt = Date.now()): LiveWeather {
  const kind = weatherKindForCode(current.weather_code, current.cloud_cover);
  const precipitation = Math.max(0, current.precipitation);
  const baseIntensity = kind === "drizzle" ? 0.35 : kind === "rain" || kind === "hail" || kind === "thunderstorm" || kind === "snow" ? 0.65 : 0;
  return {
    kind,
    intensity: Math.min(1, Math.max(baseIntensity, precipitation / 5)),
    cloudCover: Math.min(1, Math.max(0, current.cloud_cover / 100)),
    temperature: current.temperature_2m,
    windSpeed: current.wind_speed_10m,
    thunderstorm: current.weather_code === 95 || current.weather_code === 96 || current.weather_code === 99,
    updatedAt,
    hourly: [],
    daily: [],
  };
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hourlyForecast(value: unknown): HourlyForecast[] {
  if (!isRecord(value)) return [];
  const { time, weather_code, temperature_2m, precipitation_probability } = value;
  if (!Array.isArray(time) || !Array.isArray(weather_code) || !Array.isArray(temperature_2m)) return [];
  const length = Math.min(time.length, weather_code.length, temperature_2m.length, 24);
  return Array.from({ length }, (_, index) => {
    const hour = time[index];
    const code = weather_code[index];
    const temperature = temperature_2m[index];
    const probability = Array.isArray(precipitation_probability) ? precipitation_probability[index] : null;
    if (typeof hour !== "string" || !finiteNumber(code) || !finiteNumber(temperature)) return null;
    return {
      time: hour,
      kind: weatherKindForCode(code),
      temperature,
      precipitationProbability: finiteNumber(probability) ? Math.min(100, Math.max(0, probability)) : null,
    };
  }).filter((entry): entry is HourlyForecast => entry !== null);
}

function dailyForecast(value: unknown): DailyForecast[] {
  if (!isRecord(value)) return [];
  const { time, weather_code, temperature_2m_max, temperature_2m_min, precipitation_probability_max } = value;
  if (!Array.isArray(time) || !Array.isArray(weather_code) || !Array.isArray(temperature_2m_max) ||
    !Array.isArray(temperature_2m_min)) return [];
  const length = Math.min(time.length, weather_code.length, temperature_2m_max.length, temperature_2m_min.length, 7);
  return Array.from({ length }, (_, index) => {
    const date = time[index];
    const code = weather_code[index];
    const temperatureMax = temperature_2m_max[index];
    const temperatureMin = temperature_2m_min[index];
    const probability = Array.isArray(precipitation_probability_max) ? precipitation_probability_max[index] : null;
    if (typeof date !== "string" || !finiteNumber(code) || !finiteNumber(temperatureMax) ||
      !finiteNumber(temperatureMin)) return null;
    return {
      date,
      kind: weatherKindForCode(code),
      temperatureMax,
      temperatureMin,
      precipitationProbability: finiteNumber(probability) ? Math.min(100, Math.max(0, probability)) : null,
    };
  }).filter((entry): entry is DailyForecast => entry !== null);
}

export async function fetchLiveWeather(location: WeatherLocation, signal: AbortSignal): Promise<LiveWeather> {
  const params = new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    current: "temperature_2m,wind_speed_10m,precipitation,weather_code,cloud_cover",
    hourly: "temperature_2m,precipitation_probability,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    forecast_hours: "24",
    forecast_days: "7",
    temperature_unit: "celsius",
    wind_speed_unit: "kmh",
    timezone: "auto",
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal });
  if (!response.ok) throw new Error("Could not fetch live weather");
  const body: unknown = await response.json();
  if (!isRecord(body) || !isRecord(body.current)) throw new Error("Live weather response was incomplete");
  const { weather_code, cloud_cover, precipitation, temperature_2m, wind_speed_10m } = body.current;
  if (!finiteNumber(weather_code) || !finiteNumber(cloud_cover) || !finiteNumber(precipitation) ||
    !finiteNumber(temperature_2m) || !finiteNumber(wind_speed_10m)) {
    throw new Error("Live weather response was invalid");
  }
  return {
    ...liveWeatherFromCurrent({ weather_code, cloud_cover, precipitation, temperature_2m, wind_speed_10m }),
    hourly: hourlyForecast(body.hourly),
    daily: dailyForecast(body.daily),
  };
}

export async function searchWeatherLocations(query: string, signal: AbortSignal): Promise<WeatherLocation[]> {
  const name = query.trim();
  if (name.length < 2) throw new Error("Enter at least two characters to search");
  const params = new URLSearchParams({ name, count: "5", language: "en", format: "json" });
  const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`, { signal });
  if (!response.ok) throw new Error("Could not search for that location");
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.results)) return [];
  return body.results.flatMap((result): WeatherLocation[] => {
    if (!isRecord(result) || typeof result.name !== "string" ||
      !finiteNumber(result.latitude) || result.latitude < -90 || result.latitude > 90 ||
      !finiteNumber(result.longitude) || result.longitude < -180 || result.longitude > 180) return [];
    const details = [result.admin1, result.country].filter((part): part is string => typeof part === "string" && part.length > 0);
    return [{ name: [result.name, ...details].join(", "), latitude: result.latitude, longitude: result.longitude }];
  });
}
