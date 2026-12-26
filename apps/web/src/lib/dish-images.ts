/**
 * Maps dish names and restaurant cuisines to local photorealistic food photography
 * bundled in apps/web/public/images/dishes/ (served from Cloudflare Static Assets —
 * zero external image hotlinks, zero CSP exceptions, instant edge caching).
 */
export function getDishImage(name: string, cuisine?: string): string {
  const s = `${name} ${cuisine ?? ""}`.toLowerCase();
  if (/chole|bhature|chickpea/.test(s)) return "/images/dishes/chole-bhature.jpg";
  if (/kadai|paneer|butter masala|tikka masala|makhani|kofta|dal|curries|curry(?!.*prawn|.*fish|.*crab|.*seafood)/.test(s))
    return "/images/dishes/kadai-paneer.jpg";
  if (/paratha|roti|naan|kulcha|aloo/.test(s)) return "/images/dishes/aloo-paratha.jpg";
  if (/biryani|pulao|dum\b/.test(s)) return "/images/dishes/biryani.jpg";
  if (/dosa|idli|vada|upma|uttapam|sambar|south indian|pongal|appam/.test(s))
    return "/images/dishes/masala-dosa.jpg";
  if (/manchurian|schezwan|noodle|fried rice|hakka|kung pao|chinese|chilli|momos|spring roll/.test(s))
    return "/images/dishes/indo-chinese.jpg";
  if (/pav bhaji|vada pav|bhel|pani puri|chaat|dabeli|street food|samosa|kathi|roll/.test(s))
    return "/images/dishes/street-food.jpg";
  if (/gulab|jamun|rasmalai|brownie|custard|dessert|kheer|halwa|cake|ice cream|payasam|laddu|chikki/.test(s))
    return "/images/dishes/dessert.jpg";
  if (/salad|quinoa|millet|khichdi|healthy|sprout|bowl/.test(s))
    return "/images/dishes/healthy-bowl.jpg";
  if (/prawn|fish|crab|seafood|coastal|shrimp|chettinad/.test(s))
    return "/images/dishes/seafood.jpg";
  return "/images/dishes/kadai-paneer.jpg";
}

export function getCuisineImage(cuisine: string): string {
  return getDishImage("", cuisine);
}
