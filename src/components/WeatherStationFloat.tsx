import { ChevronDown, ChevronUp, Cloud, CloudDrizzle, CloudFog, CloudHail, CloudLightning, CloudRain, CloudSnow, MapPin, Sun, Wind, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { WEATHER_KIND_LABEL, type DailyForecast, type HourlyForecast, type LiveWeather, type WeatherLocation } from "../weather";
import type { WeatherKind } from "../scene/world/Weather";
import "./WeatherStationFloat.css";

interface WeatherStationFloatProps {
  location: WeatherLocation | null;
  weather: LiveWeather | null;
  loading: boolean;
  error: string;
  getAnchor: () => { x: number; y: number; visible: boolean } | null;
  onClose: () => void;
}

const FORECAST_ICONS: Record<WeatherKind, LucideIcon> = {
  clear: Sun,
  partlyCloudy: Cloud,
  overcast: Cloud,
  mist: CloudFog,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  snow: CloudSnow,
  hail: CloudHail,
  thunderstorm: CloudLightning,
};

function ForecastIcon({ kind }: { kind: WeatherKind }) {
  const Icon = FORECAST_ICONS[kind];
  return <Icon className="weather-forecast-icon" size={15} aria-hidden="true" />;
}

function hourLabel(time: string) {
  const hour = Number(time.match(/T(\d{2}):/)?.[1]);
  return Number.isInteger(hour) && hour >= 0 && hour < 24
    ? new Date(Date.UTC(2000, 0, 1, hour)).toLocaleTimeString([], { hour: "numeric", timeZone: "UTC" })
    : "—";
}

function dayLabel(date: string, index: number) {
  if (index === 0) return "Today";
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString([], { weekday: "short", timeZone: "UTC" });
}

function HourlyForecastList({ forecast }: { forecast: HourlyForecast[] }) {
  return (
    <ol className="weather-station-hourly" aria-label="Hourly forecast">
      {forecast.map((hour) => (
        <li key={hour.time}>
          <span>{hourLabel(hour.time)}</span>
          <ForecastIcon kind={hour.kind} />
          <strong>{Math.round(hour.temperature)}°</strong>
          <small>{hour.precipitationProbability === null ? "—" : `${hour.precipitationProbability}%`}</small>
        </li>
      ))}
    </ol>
  );
}

function DailyForecastList({ forecast }: { forecast: DailyForecast[] }) {
  return (
    <ol className="weather-station-daily" aria-label="7-day forecast">
      {forecast.map((day, index) => (
        <li key={day.date}>
          <span>{dayLabel(day.date, index)}</span>
          <ForecastIcon kind={day.kind} />
          <small>{day.precipitationProbability === null ? "—" : `${day.precipitationProbability}%`}</small>
          <strong>{Math.round(day.temperatureMax)}° <span>{Math.round(day.temperatureMin)}°</span></strong>
        </li>
      ))}
    </ol>
  );
}

/** A compact readout that floats above the live-weather mast, like the village's other status bubbles. */
export function WeatherStationFloat({ location, weather, loading, error, getAnchor, onClose }: WeatherStationFloatProps) {
  const root = useRef<HTMLDivElement>(null);
  const [forecastOpen, setForecastOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let frame = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const element = root.current;
      const anchor = getAnchor();
      if (!element) return;
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      const x = anchor?.visible ? anchor.x : window.innerWidth / 2;
      const y = anchor?.visible ? anchor.y : window.innerHeight - 24;
      const left = Math.max(width / 2 + 10, Math.min(window.innerWidth - width / 2 - 10, x));
      const bottom = Math.max(height + 12, Math.min(window.innerHeight - 12, y));
      element.style.transform = `translate(${Math.round(left)}px, ${Math.round(bottom)}px) translate(-50%, -100%)`;
      element.style.visibility = "visible";
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [getAnchor]);

  return (
    <div ref={root} className="weather-station-float" style={{ visibility: "hidden" }}>
      <section className={`weather-station-card${forecastOpen ? " expanded" : ""}`} aria-label="Weather station readings">
        <header>
          <span><CloudLightning size={14} /> WEATHER STATION</span>
          <button aria-label="Close weather station readings" onClick={onClose}><X size={14} /></button>
        </header>
        <h3>{location?.name ?? "Awaiting a location"}</h3>
        {weather ? (
          <>
            <div className="weather-station-current">
              <strong>{Math.round(weather.temperature)}°C</strong>
              <span>{WEATHER_KIND_LABEL[weather.kind]}</span>
            </div>
            <div className="weather-station-details">
              <div><Wind size={14} /><span>Wind</span><strong>{Math.round(weather.windSpeed)} km/h</strong></div>
              <div><Cloud size={14} /><span>Cloud cover</span><strong>{Math.round(weather.cloudCover * 100)}%</strong></div>
            </div>
            <small className="weather-station-updated">Last signal · {new Date(weather.updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}{loading ? " · updating…" : ""}</small>
          </>
        ) : (
          <p className="weather-station-empty">{loading ? "Scanning the skies…" : "Choose a location in Village settings to begin readings."}</p>
        )}
        {error && <p className="weather-station-error" role="status">{error}</p>}
        {location && <p className="weather-station-coordinate"><MapPin size={12} /> Live readings · Open-Meteo</p>}
        {weather && (
          <>
            <button
              type="button"
              className="weather-station-forecast-toggle"
              aria-expanded={forecastOpen}
              aria-controls="weather-station-forecast"
              onClick={() => setForecastOpen((open) => !open)}
            >
              {forecastOpen ? "Hide forecast" : "Hourly & 7-day forecast"}
              {forecastOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            <div id="weather-station-forecast" className="weather-station-forecast" hidden={!forecastOpen}>
              {weather.hourly.length > 0 && <section><h4>Next 24 hours</h4><HourlyForecastList forecast={weather.hourly} /></section>}
              {weather.daily.length > 0 && <section><h4>7-day outlook</h4><DailyForecastList forecast={weather.daily} /></section>}
              {weather.hourly.length === 0 && weather.daily.length === 0 && <p className="weather-station-empty">Forecast is not available right now.</p>}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
