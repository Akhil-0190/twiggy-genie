export interface LiveDiningContext {
  city: string;
  istTime: string;
  mealSlot: "Breakfast" | "Lunch" | "Evening Snacks" | "Dinner" | "Late Night";
  temperatureC: number | null;
  weatherLabel: string;
  isRainy: boolean;
  suggestionHeadline: string;
  suggestedPrompt: string;
  promptContext: string;
}

const weatherCache = new Map<
  string,
  {
    tempC: number;
    weatherCode: number;
    rainMm: number;
    precipMm: number;
    cloudCover: number;
    fetchedAt: number;
  }
>();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function mapWmoCode(
  code: number,
  rainMm: number,
  precipMm: number,
  cloudCover: number
): { label: string; isRainy: boolean } {
  const hasRealRain = rainMm >= 0.3 || precipMm >= 0.5;

  if (code >= 95 && hasRealRain) return { label: "Thunderstorm", isRainy: true };
  if (code >= 80 && code <= 82 && hasRealRain) {
    return { label: "Rain Showers", isRainy: true };
  }
  if (code >= 61 && code <= 67 && hasRealRain) {
    return { label: "Rainy", isRainy: true };
  }
  if (code >= 51 && code <= 57) {
    // Open-Meteo often emits trace model drizzle (code 51) at 0.0mm rain; don't claim Rainy unless measurable rain!
    if (hasRealRain) return { label: "Light Drizzle", isRainy: true };
    return cloudCover >= 70
      ? { label: "Mostly Cloudy", isRainy: false }
      : { label: "Partly Cloudy", isRainy: false };
  }
  if (code >= 71 && code <= 77) return { label: "Chilly", isRainy: false };
  if (code === 45 || code === 48) return { label: "Misty", isRainy: false };
  if (code === 3) return { label: "Overcast", isRainy: false };
  if (code === 2) return { label: "Mostly Cloudy", isRainy: false };
  if (code === 1) return { label: "Partly Cloudy", isRainy: false };
  if (code === 0) return { label: "Clear Sky", isRainy: false };
  return cloudCover >= 70
    ? { label: "Mostly Cloudy", isRainy: false }
    : { label: "Pleasant", isRainy: false };
}

function getIstMealSlot(now: Date): {
  istTime: string;
  mealSlot: LiveDiningContext["mealSlot"];
} {
  // Convert to Asia/Kolkata (+05:30)
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const h = ist.getUTCHours();
  const m = String(ist.getUTCMinutes()).padStart(2, "0");
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const istTime = `${h12}:${m} ${period} IST`;

  if (h >= 6 && h < 11) return { istTime, mealSlot: "Breakfast" };
  if (h >= 11 && h < 16) return { istTime, mealSlot: "Lunch" };
  if (h >= 16 && h < 19) return { istTime, mealSlot: "Evening Snacks" };
  if (h >= 19 && h < 23) return { istTime, mealSlot: "Dinner" };
  return { istTime, mealSlot: "Late Night" };
}

async function fetchOpenMeteo(
  city: string,
  lat: number,
  lng: number
): Promise<{
  tempC: number;
  weatherCode: number;
  rainMm: number;
  precipMm: number;
  cloudCover: number;
} | null> {
  const cached = weatherCache.get(city);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return {
      tempC: cached.tempC,
      weatherCode: cached.weatherCode,
      rainMm: cached.rainMm,
      precipMm: cached.precipMm,
      cloudCover: cached.cloudCover,
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code,precipitation,rain,cloud_cover`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        weather_code?: number;
        precipitation?: number;
        rain?: number;
        cloud_cover?: number;
      };
    };
    const tempC = data.current?.temperature_2m;
    const weatherCode = data.current?.weather_code;
    if (typeof tempC !== "number" || typeof weatherCode !== "number") {
      return null;
    }
    const rainMm = typeof data.current?.rain === "number" ? data.current.rain : 0;
    const precipMm =
      typeof data.current?.precipitation === "number"
        ? data.current.precipitation
        : 0;
    const cloudCover =
      typeof data.current?.cloud_cover === "number"
        ? data.current.cloud_cover
        : 0;

    weatherCache.set(city, {
      tempC,
      weatherCode,
      rainMm,
      precipMm,
      cloudCover,
      fetchedAt: Date.now(),
    });
    return {
      tempC: Math.round(tempC),
      weatherCode,
      rainMm,
      precipMm,
      cloudCover,
    };
  } catch {
    return null;
  }
}

export async function getLiveDiningContext(
  city: string,
  lat: number,
  lng: number
): Promise<LiveDiningContext> {
  const { istTime, mealSlot } = getIstMealSlot(new Date());
  const weather = await fetchOpenMeteo(city, lat, lng);

  const temperatureC = weather ? Math.round(weather.tempC) : null;
  const { label: weatherLabel, isRainy } = weather
    ? mapWmoCode(
        weather.weatherCode,
        weather.rainMm,
        weather.precipMm,
        weather.cloudCover
      )
    : { label: "Pleasant", isRainy: false };

  let suggestionHeadline: string;
  let suggestedPrompt: string;

  if (isRainy) {
    suggestionHeadline = `Rainy ${mealSlot.toLowerCase()} vibes — warm spicy comfort food?`;
    suggestedPrompt = `It's rainy in ${city} right now — suggest something hot, spicy, and comforting for ${mealSlot.toLowerCase()} within my budget`;
  } else if (temperatureC !== null && temperatureC >= 31) {
    suggestionHeadline = `Warm ${temperatureC}°C ${mealSlot.toLowerCase()} — something light or a cool dessert?`;
    suggestedPrompt = `It's hot (${temperatureC}°C) in ${city} — suggest something light or refreshing for ${mealSlot.toLowerCase()} within my budget`;
  } else if (mealSlot === "Breakfast") {
    suggestionHeadline = "Morning fuel — crispy South Indian dosa, idli, or upma?";
    suggestedPrompt = `Suggest a quick breakfast in ${city} arriving fast within my budget`;
  } else if (mealSlot === "Lunch") {
    suggestionHeadline = "Lunchtime — craving a hearty biryani, thali, or North Indian?";
    suggestedPrompt = `Suggest a great lunch dish in ${city} under my budget`;
  } else if (mealSlot === "Evening Snacks") {
    suggestionHeadline = "Evening cravings — hot street food, chaat, or a sweet treat?";
    suggestedPrompt = `Suggest a tasty evening snack or street food in ${city} under ₹250`;
  } else if (mealSlot === "Dinner") {
    suggestionHeadline = "Dinner time — rich curries, biryani, or comfort classics?";
    suggestedPrompt = `Suggest a top-rated dinner dish in ${city} within my budget`;
  } else {
    suggestionHeadline = "Late-night cravings — quick bites that arrive fast?";
    suggestedPrompt = `Suggest something quick for late-night cravings in ${city} within my budget`;
  }

  const weatherStr =
    temperatureC !== null
      ? `${temperatureC}°C, ${weatherLabel}`
      : weatherLabel;

  return {
    city,
    istTime,
    mealSlot,
    temperatureC,
    weatherLabel,
    isRainy,
    suggestionHeadline,
    suggestedPrompt,
    promptContext: `Current local time in ${city}: ${istTime} (${mealSlot}). Live weather: ${weatherStr}. Use this naturally when the user asks for suggestions or weather/time-appropriate food.`,
  };
}
