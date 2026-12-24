/**
 * The weather of one city, from Open-Meteo. Nothing is asked for before a person has chosen the city. The service then
 * gets the coordinates, rounded to about 11 km, and no more than once in half an hour for all tabs together.
 */
export const FORECAST = "https://api.open-meteo.com/v1/forecast";
export const PLACES = "https://geocoding-api.open-meteo.com/v1/search";
const FRESH = 30 * 60_000;
const RETRY = 5 * 60_000;
export const STALE = 12 * 60 * 60_000; // older weather is not shown in the line

const area = chrome.storage.local;
const KEYS = ["skyPlace", "skyWeather", "skyFailed", "skyOff"];
const failure = (message, code = "sky_unavailable") => Object.assign(new Error(message), { code });

async function ask(address, query, stop) {
  const url = new URL(address);
  url.search = new URLSearchParams(query);
  try {
    const answer = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.any([AbortSignal.timeout(10_000), ...(stop ? [stop] : [])]) });
    if (!answer.ok) throw new Error(`status ${answer.status}`);
    return await answer.json();
  } catch (e) { throw failure(e.message); }
}

/* ---------- the city ---------- */

const rounded = (degrees) => Math.round(degrees * 10) / 10;
function known(zone) {
  try { return new Intl.DateTimeFormat("en", { timeZone: zone }) && zone; } catch { return undefined; }
}

export async function findPlaces(text, language) {
  const name = text.trim();
  if (!name) return [];
  const { results = [] } = await ask(PLACES, { name, count: 6, language, format: "json" });
  return results.filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude)).map((r) => ({
    name: String(r.name), region: r.admin1 ?? "", country: r.country ?? "", latitude: rounded(r.latitude), longitude: rounded(r.longitude), zone: known(r.timezone),
  }));
}

/** A place that a person describes. Without a `zone` the Mac's clock counts there. */
export function ownPlace({ name, latitude, longitude, zone }) {
  const read = (text, most, field) => {
    const typed = String(text).trim().replace(",", ".").replace("−", "-");
    const value = Number(typed);
    if (!/^[+-]?\d+(\.\d*)?$/.test(typed) || Math.abs(value) > most) throw Object.assign(failure(`wrong ${field}`, `sky_${field}`), { field });
    return rounded(value) || 0; // no minus before a zero
  };
  const at = { latitude: read(latitude, 90, "latitude"), longitude: read(longitude, 180, "longitude") };
  return { name: String(name).trim() || `${at.latitude}°, ${at.longitude}°`.replaceAll("-", "−"), region: "", country: "", ...at, zone: zone ? known(zone) : undefined };
}

export const place = async () => (await area.get("skyPlace")).skyPlace ?? null;
/** The weather of the last city goes with it. */
export async function setPlace(next) {
  // The new city comes first, or somebody would ask about the old one once more.
  if (next) await area.set({ skyPlace: next }); else await area.remove("skyPlace");
  running?.abort();
  await area.remove(["skyWeather", "skyFailed"]);
}

export const isOn = async () => !(await area.get("skyOff")).skyOff;
export const turn = (on) => (on ? area.remove("skyOff") : area.set({ skyOff: true }));
export const onChange = (fn) => area.onChanged.addListener((changes) => { if (KEYS.some((key) => key in changes)) fn(changes); });

/* ---------- the weather ---------- */

/** From the numbers of the World Meteorological Organization. */
export function kindOf(code) {
  if (code <= 1) return "clear";
  if (code === 2) return "partly";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "storm";
  return "cloudy";
}

const number = (value) => { if (!Number.isFinite(value)) throw failure("not a number"); return value; };
const rows = (table, make) => number(table?.time?.length) && table.time.map((time, i) => make(number(time) * 1000, (name) => number(table[name]?.[i]), i));

function read({ current, hourly, daily, timezone }) {
  const now = (name) => number(current?.[name]);
  return {
    zone: known(timezone), // in which the service cut the days
    now: { temperature: now("temperature_2m"), feels: now("apparent_temperature"), kind: kindOf(now("weather_code")), night: !now("is_day"), clouds: now("cloud_cover"), wind: now("wind_speed_10m") },
    // The service does not know the chance of rain everywhere.
    hours: rows(hourly, (when, of, i) => ({ when, temperature: of("temperature_2m"), kind: kindOf(of("weather_code")), night: !of("is_day"), rain: hourly.precipitation_probability?.[i] ?? null })),
    days: rows(daily, (when, of, i) => ({ when, low: of("temperature_2m_min"), high: of("temperature_2m_max"), kind: kindOf(of("weather_code")), rain: daily.precipitation_probability_max?.[i] ?? null })),
  };
}

const spot = ({ latitude, longitude }) => `${latitude} ${longitude}`;
const within = (since, time) => { const age = Date.now() - (since ?? 0); return age >= 0 && age < time; };

let running = null; // the request of this tab
area.onChanged.addListener((changes) => { if (changes.skyPlace) running?.abort(); });

/** What is known already, without asking anybody: `{ here, weather, failed }`. */
export async function stored() {
  const { skyPlace: here = null, skyWeather, skyFailed } = await area.get(KEYS);
  return { here, weather: here && skyWeather?.spot === spot(here) ? skyWeather : null, failed: within(skyFailed, RETRY) };
}

/** Asks for the weather when it is old or missing. Whoever shows it hears of news from `onChange`. */
export const refresh = () => navigator.locks.request("fnq-sky", async () => {
  const { skyPlace: here, skyWeather, skyFailed, skyOff } = await area.get(KEYS);
  if (!here || skyOff) return null;
  const kept = skyWeather?.spot === spot(here) ? skyWeather : null;
  if (within(kept?.at, FRESH) || within(skyFailed, RETRY) || globalThis.document?.hidden) return kept;
  let fresh;
  const mine = running = new AbortController();
  try {
    fresh = { spot: spot(here), at: Date.now(), ...read(await ask(FORECAST, {
      latitude: here.latitude, longitude: here.longitude,
      current: "temperature_2m,apparent_temperature,weather_code,cloud_cover,wind_speed_10m,is_day",
      hourly: "temperature_2m,weather_code,precipitation_probability,is_day",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      timezone: "auto", timeformat: "unixtime", wind_speed_unit: "ms", forecast_hours: 24, forecast_days: 5,
    }, mine.signal)) };
  } catch (e) {
    if (mine.signal.aborted) return null; // the city was changed
    console.warn("fnq:", e.message);
    if (await still(here)) await area.set({ skyFailed: Date.now() });
    return kept;
  } finally { running = null; }
  // Meanwhile the person may have chosen another city, or none.
  if (!await still(here)) return null;
  await area.set({ skyWeather: fresh });
  await area.remove("skyFailed");
  if (await still(here)) return fresh;
  await area.remove("skyWeather");
  return null;
});
async function still(here) {
  const now = await place();
  return now !== null && spot(now) === spot(here);
}
