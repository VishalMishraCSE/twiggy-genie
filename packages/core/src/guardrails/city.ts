import { TwiggyDomainError } from "../errors.js";

export interface LocalRestaurantSuggestion {
  id: string;
  name: string;
  cuisine?: string;
}

/** Case-insensitive city equality check (fails closed if either city is missing). */
export function isSameCity(
  userCity: string | null | undefined,
  restaurantCity: string | null | undefined,
): boolean {
  const u = (userCity ?? "").trim().toLowerCase();
  const r = (restaurantCity ?? "").trim().toLowerCase();
  return Boolean(u) && Boolean(r) && u === r;
}

export function createOutOfCityError(params: {
  restaurantName: string;
  restaurantId?: string;
  restaurantCity: string;
  userCity: string;
  localSuggestions?: LocalRestaurantSuggestion[];
}): TwiggyDomainError {
  const suggestions = (params.localSuggestions ?? []).slice(0, 3);
  const suggestionText =
    suggestions.length > 0
      ? `Try open options in ${params.userCity} instead: ${suggestions
          .map((s) => (s.cuisine ? `${s.name} (${s.cuisine})` : s.name))
          .join(", ")}. Or call search_restaurants for ${params.userCity}.`
      : `Call search_restaurants for ${params.userCity} to find open local restaurants, or update your delivery city in Profile.`;

  return new TwiggyDomainError(
    "OUT_OF_CITY",
    `${params.restaurantName} is in ${params.restaurantCity}, outside your delivery city (${params.userCity}). Ordering is only allowed from restaurants in ${params.userCity}.`,
    suggestionText,
    {
      userCity: params.userCity,
      restaurantCity: params.restaurantCity,
      ...(params.restaurantId ? { restaurantId: params.restaurantId } : {}),
      ...(suggestions.length > 0 ? { localSuggestions: suggestions } : {}),
    },
  );
}
