import { CITY_CENTROIDS, getMinutesInIST, type City } from "@twiggy/core";

export interface ContextualSuggestion {
  label: string;
  prompt: string;
  reason: string;
}

export interface SuggestionsResponse {
  city: City;
  timeOfDay: "breakfast" | "lunch" | "snack" | "dinner" | "late_night";
  weather: {
    source: "open-meteo" | "unavailable";
    temperatureC: number | null;
    isRainy: boolean;
  };
  suggestions: ContextualSuggestion[];
}

function getTimeBucket(now: Date): SuggestionsResponse["timeOfDay"] {
  const hour = Math.floor(getMinutesInIST(now) / 60);
  if (hour >= 6 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "snack";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late_night";
}

/**
 * Bonus: Time-of-day + Open-Meteo weather suggestions.
 * Fails silently: if Open-Meteo times out or returns non-2xx, falls back cleanly to time-of-day chips.
 */
export async function getContextualSuggestions(
  city: City,
  now: Date = new Date(),
  fetchImpl: typeof fetch = fetch,
): Promise<SuggestionsResponse> {
  const timeOfDay = getTimeBucket(now);
  let weather: SuggestionsResponse["weather"] = {
    source: "unavailable",
    temperatureC: null,
    isRainy: false,
  };

  try {
    const coords = CITY_CENTROIDS[city];
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,precipitation,rain`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2_500);
    try {
      const res = await fetchImpl(url, { signal: controller.signal });
      if (res.ok) {
        const data = (await res.json()) as {
          current?: { temperature_2m?: number; precipitation?: number; rain?: number };
        };
        const temp = data.current?.temperature_2m;
        const rain = (data.current?.rain ?? 0) + (data.current?.precipitation ?? 0);
        weather = {
          source: "open-meteo",
          temperatureC: typeof temp === "number" ? Number(temp.toFixed(1)) : null,
          isRainy: rain > 0,
        };
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fail silently by design
  }

  const suggestions: ContextualSuggestion[] = [];
  if (weather.isRainy) {
    suggestions.push({
      label: "Rainy-day spicy comfort",
      prompt: "Something warm and spicy under ₹300",
      reason: "It's raining in your city",
    });
  } else if (weather.temperatureC !== null && weather.temperatureC >= 32) {
    suggestions.push({
      label: "Light & cool meal",
      prompt: "Something light and mild under ₹250",
      reason: `Warm (${weather.temperatureC}°C) outside`,
    });
  }

  const byTime: Record<SuggestionsResponse["timeOfDay"], ContextualSuggestion[]> = {
    breakfast: [
      { label: "Quick breakfast", prompt: "South Indian breakfast under ₹250 in 25 minutes", reason: "Morning pick" },
      { label: "Mild start", prompt: "A mild healthy meal under ₹300", reason: "Easy morning" },
    ],
    lunch: [
      { label: "Fast lunch", prompt: "A filling meal under ₹350 arriving in 30 minutes", reason: "Lunch hour" },
      { label: "Light Jain lunch", prompt: "Get me a light Jain lunch", reason: "Midday favorite" },
    ],
    snack: [
      { label: "Evening snack", prompt: "Street food snack under ₹200", reason: "Evening cravings" },
      { label: "Sweet bite", prompt: "A dessert under ₹150", reason: "Tea-time treat" },
    ],
    dinner: [
      { label: "Spicy dinner", prompt: "Order something spicy under ₹350 in 35 minutes", reason: "Dinner pick" },
      { label: "Dinner for 4", prompt: "Use Meal Solver for 4 people under ₹900", reason: "Group dinner" },
    ],
    late_night: [
      { label: "Late-night bites", prompt: "Show open restaurants right now under ₹350", reason: "Open past midnight" },
      { label: "Comfort bowl", prompt: "Something warm and filling under ₹400", reason: "Night craving" },
    ],
  };

  suggestions.push(...byTime[timeOfDay]);

  return {
    city,
    timeOfDay,
    weather,
    suggestions: suggestions.slice(0, 3),
  };
}
