import { useCallback, useEffect, useRef, useState } from "react";
import { fetchLiveWeather, searchWeatherLocations, type LiveWeather, type WeatherLocation } from "./weather.js";

const LOCATION_KEY = "gitkeep-weather-location";
const REFRESH_MS = 10 * 60 * 1000;

function validLocation(value: unknown): value is WeatherLocation {
  if (typeof value !== "object" || value === null) return false;
  const location = value as Partial<WeatherLocation>;
  return typeof location.name === "string" &&
    typeof location.latitude === "number" && Number.isFinite(location.latitude) && location.latitude >= -90 && location.latitude <= 90 &&
    typeof location.longitude === "number" && Number.isFinite(location.longitude) && location.longitude >= -180 && location.longitude <= 180;
}

function savedLocation(): WeatherLocation | null {
  if (typeof window === "undefined") return null;
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(LOCATION_KEY) ?? "null");
    return validLocation(value) ? value : null;
  } catch {
    return null;
  }
}

export function useRealWeather(enabled: boolean) {
  const [location, setLocation] = useState<WeatherLocation | null>(savedLocation);
  const [weather, setWeather] = useState<LiveWeather | null>(null);
  const [locations, setLocations] = useState<WeatherLocation[]>([]);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [weatherError, setWeatherError] = useState("");
  const [locationError, setLocationError] = useState("");
  const searchRequest = useRef<AbortController | null>(null);

  const selectLocation = useCallback((next: WeatherLocation) => {
    setLocation(next);
    setWeather(null);
    setWeatherError("");
    setLocations([]);
    setLocationError("");
    window.localStorage.setItem(LOCATION_KEY, JSON.stringify(next));
  }, []);

  const useCurrentLocation = useCallback(() => {
    setLocationError("");
    if (!navigator.geolocation) {
      setLocationError("Location access is unavailable here. Search for a city instead.");
      return;
    }
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => selectLocation({ name: "Current position", latitude: coords.latitude, longitude: coords.longitude }),
        () => setLocationError("Could not get your location. Allow location access or search for a city."),
        { enableHighAccuracy: false, maximumAge: 10 * 60 * 1000, timeout: 12_000 },
      );
    } catch {
      setLocationError("Could not get your location. Allow location access or search for a city.");
    }
  }, [selectLocation]);

  const searchLocations = useCallback(async (query: string) => {
    searchRequest.current?.abort();
    const controller = new AbortController();
    searchRequest.current = controller;
    setSearching(true);
    setLocationError("");
    try {
      const matches = await searchWeatherLocations(query, controller.signal);
      if (!controller.signal.aborted) {
        setLocations(matches);
        if (!matches.length) setLocationError("No matching places in SMHI's forecast area. Try another city or region.");
      }
    } catch (error) {
      if (!controller.signal.aborted) setLocationError(error instanceof Error ? error.message : "Could not search for that location");
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled || !location) return undefined;
    const controller = new AbortController();
    let active = true;
    const refresh = async () => {
      setLoading(true);
      try {
        const next = await fetchLiveWeather(location, controller.signal);
        if (active) {
          setWeather(next);
          setWeatherError("");
        }
      } catch (error) {
        if (active && !controller.signal.aborted) setWeatherError(error instanceof Error ? error.message : "Could not fetch the weather forecast");
      } finally {
        if (active) setLoading(false);
      }
    };
    void refresh();
    const interval = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      if (active) setLoading(false);
      active = false;
      controller.abort();
      window.clearInterval(interval);
    };
  }, [enabled, location]);

  useEffect(() => () => searchRequest.current?.abort(), []);

  return { location, weather, locations, loading, searching, weatherError, locationError, selectLocation, useCurrentLocation, searchLocations };
}
