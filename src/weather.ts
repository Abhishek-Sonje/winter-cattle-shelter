import { z } from "zod";
import { mathura } from "./scenario.ts";
import type { Weather, WeatherHour } from "./planner.ts";

const hourMs = 3600000;
const istOffset = 5.5 * hourMs;
const forecast = z.object({
  hourly_units: z.object({ temperature_2m: z.literal("°C"), wind_speed_10m: z.literal("km/h"), precipitation: z.literal("mm") }),
  hourly: z.object({
    time: z.array(z.number().int()), temperature_2m: z.array(z.number().nullable()),
    wind_speed_10m: z.array(z.number().nonnegative().nullable()), precipitation: z.array(z.number().nonnegative().nullable()),
  }),
});

export function nightFor(instant: Date) {
  const local = new Date(instant.getTime() + istOffset);
  if (local.getUTCHours() < 6) local.setUTCDate(local.getUTCDate() - 1);
  return local.toISOString().slice(0, 10);
}

export function nightStart(night: string) {
  return new Date(`${night}T18:00:00+05:30`).toISOString();
}

export function normalizeForecast(input: unknown, night: string): WeatherHour[] {
  const { hourly } = forecast.parse(input);
  const { time, temperature_2m, wind_speed_10m, precipitation } = hourly;
  if ([temperature_2m, wind_speed_10m, precipitation].some(column => column.length !== time.length)) {
    throw new Error("Forecast columns have different lengths");
  }
  const start = Date.parse(nightStart(night));
  const selected = new Map<number, WeatherHour>();
  for (let i = 0; i < time.length; i++) {
    const timestamp = time[i] * 1000;
    if (timestamp < start || timestamp >= start + 12 * hourMs) continue;
    const temperature = temperature_2m[i], wind = wind_speed_10m[i], rain = precipitation[i];
    if (selected.has(timestamp) || temperature === null || wind === null || rain === null) {
      throw new Error("Incomplete or duplicate forecast hour");
    }
    selected.set(timestamp, { time: new Date(timestamp).toISOString(), temperature, wind, precipitation: rain });
  }
  return Array.from({ length: 12 }, (_, index) => {
    const slot = selected.get(start + index * hourMs);
    if (!slot) throw new Error("Missing overnight forecast hour");
    return slot;
  });
}

export async function fetchWeather(night: string, now: Date, previous?: Weather): Promise<Weather> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: String(mathura.latitude), longitude: String(mathura.longitude),
    hourly: "temperature_2m,wind_speed_10m,precipitation", timezone: "Asia/Kolkata",
    timeformat: "unixtime", start_date: night,
    end_date: new Date(Date.parse(nightStart(night)) + 24 * hourMs).toISOString().slice(0, 10),
  }).toString();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2200) });
      if (!response.ok) throw new Error(`Forecast HTTP ${response.status}`);
      return { kind: "live", fetchedAt: now.toISOString(), hours: normalizeForecast(await response.json(), night) };
    } catch {
      // After bounded retries, use only a recent full snapshot for this exact window.
    }
  }
  if (previous?.kind === "live" || previous?.kind === "cached") {
    const age = now.getTime() - Date.parse(previous.fetchedAt);
    if (age >= 0 && age <= 3 * hourMs && previous.hours.length === 12 && previous.hours[0].time === nightStart(night)) {
      return { ...previous, kind: "cached" };
    }
  }
  return { kind: "unavailable" };
}
