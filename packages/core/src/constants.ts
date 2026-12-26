export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;
export type City = (typeof CITIES)[number];

/** Average restaurant coordinates computed from twiggy_genie_v1/restaurants.json */
export const CITY_CENTROIDS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 },
  Mumbai: { lat: 19.05897, lng: 72.87822 },
  Delhi: { lat: 28.62248, lng: 77.21457 },
  Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Pune: { lat: 18.51159, lng: 73.87447 },
  Chennai: { lat: 13.06893, lng: 80.27467 },
};

export const CUISINES = [
  "South Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Desserts",
  "North Indian",
  "Seafood",
] as const;
export type Cuisine = (typeof CUISINES)[number];

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const CANONICAL_ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ACTIVE_LIFECYCLE_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;

export const CANCELLABLE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "PLACED",
  "ACCEPTED",
]);

/** Approved fee schedule (integer paise; dataset has no fee fields). */
export const FEE_CONFIG = {
  deliveryFeePaise: 3_000, // ₹30
  freeDeliverySubtotalPaise: 50_000, // Free at subtotal ≥ ₹500
  packagingFeePaise: 1_000, // ₹10
  gstRateBps: 500, // 5.00% on food + packaging
} as const;

/** Strictly above ₹2,000.00 requires a second acknowledgement before issuing a confirmation id. */
export const HIGH_VALUE_THRESHOLD_PAISE = 200_000;

/** Confirmation ids expire after 10 minutes. */
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

/** Default delivery ETA constants. */
export const ETA_CONFIG = {
  deliverySpeedKmh: 25,
  roadDistanceFactor: 1.3,
  minTravelMinutes: 5,
} as const;

/** IST timezone used for restaurant opening-hours evaluation. */
export const IST_TIMEZONE = "Asia/Kolkata";

/** Required non-guarantee disclaimer for Safety Receipt / allergen messaging. */
export const ALLERGEN_SAFETY_DISCLAIMER =
  "Based on the restaurant's listed ingredients; cross-contamination cannot be ruled out.";

/** Seeded dummy demo accounts (safe to publish). */
export const DEMO_ACCOUNTS = [
  {
    email: "demo.veg@twiggy.local",
    password: "TwiggyDemo123!",
    name: "Asha (Veg Demo)",
    city: "Bengaluru" as City,
    address: "12 MG Road, Indiranagar, Bengaluru",
    diet: "veg" as Diet,
    allergens: ["peanut"],
    defaultBudgetPaise: 50_000,
  },
  {
    email: "demo.jain@twiggy.local",
    password: "TwiggyDemo123!",
    name: "Rohan (Jain Demo)",
    city: "Mumbai" as City,
    address: "45 Bandra West, Mumbai",
    diet: "jain" as Diet,
    allergens: ["gluten"],
    defaultBudgetPaise: 45_000,
  },
  {
    email: "demo.egg@twiggy.local",
    password: "TwiggyDemo123!",
    name: "Neha (Eggetarian Demo)",
    city: "Delhi" as City,
    address: "8 Connaught Place, New Delhi",
    diet: "eggetarian" as Diet,
    allergens: ["shellfish"],
    defaultBudgetPaise: 60_000,
  },
  {
    email: "demo.nonveg@twiggy.local",
    password: "TwiggyDemo123!",
    name: "Karthik (Non-Veg Demo)",
    city: "Hyderabad" as City,
    address: "21 Jubilee Hills, Hyderabad",
    diet: "nonveg" as Diet,
    allergens: ["dairy"],
    defaultBudgetPaise: 70_000,
  },
] as const;

/**
 * Default simulator stage durations in milliseconds at speedMultiplier = 1.
 * Configurable via SIMULATOR_SPEED_MULTIPLIER for live demos.
 */
export const SIMULATOR_STAGE_DELAYS_MS = {
  PLACED_TO_ACCEPTED: 15_000,
  ACCEPTED_TO_PREPARING: 30_000,
  PREPARING_TO_OUT_FOR_DELIVERY: 60_000,
  OUT_FOR_DELIVERY_TO_DELIVERED: 60_000,
} as const;
