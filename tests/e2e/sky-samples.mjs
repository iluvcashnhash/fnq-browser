import { startOfDay } from "../../extension/lib/sky/astro.js";

/** Made-up answers in the shape of Open-Meteo. */
export const TOKYO = { id: 1, name: "Токио", latitude: 35.6895, longitude: 139.69171, timezone: "Asia/Tokyo", country: "Япония", admin1: "Токио", population: 1 };

export function forecast(temperature, code, { now = Date.now(), zone = "Asia/Tokyo" } = {}) {
  const hour = Math.floor(now / 3_600_000) * 3600;
  const list = (count, make) => Array.from({ length: count }, (_, i) => make(i));
  const midnight = startOfDay(new Date(now), zone) / 1000;
  return {
    timezone: zone,
    current: { time: hour, temperature_2m: temperature, apparent_temperature: temperature - 3, weather_code: code, cloud_cover: 84, wind_speed_10m: 3.4, is_day: 1 },
    hourly: { time: list(24, (i) => hour + i * 3600), temperature_2m: list(24, (i) => temperature + (i % 5)), weather_code: list(24, () => code), precipitation_probability: list(24, (i) => i * 4), is_day: list(24, (i) => Number(i < 4)) },
    daily: { time: list(5, (i) => midnight + i * 86_400), weather_code: list(5, () => code), temperature_2m_max: list(5, (i) => temperature + i), temperature_2m_min: list(5, (i) => temperature - 5 - i), precipitation_probability_max: list(5, () => 60) },
  };
}
