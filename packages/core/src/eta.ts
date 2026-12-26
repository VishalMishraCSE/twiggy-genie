import { ETA_CONFIG } from "./constants.js";

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface EtaOptions {
  deliverySpeedKmh?: number;
  roadDistanceFactor?: number;
  minTravelMinutes?: number;
}

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle Haversine distance in kilometers between two coordinates. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const clamped = Math.min(1, Math.max(0, h));
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(clamped));
}

/**
 * Travel minutes = max(minTravelMinutes, ceil((haversineKm * roadDistanceFactor / speedKmh) * 60)).
 */
export function calculateTravelMinutes(
  from: GeoPoint,
  to: GeoPoint,
  options: EtaOptions = {},
): number {
  const speedKmh = options.deliverySpeedKmh ?? ETA_CONFIG.deliverySpeedKmh;
  const roadFactor = options.roadDistanceFactor ?? ETA_CONFIG.roadDistanceFactor;
  const minTravel = options.minTravelMinutes ?? ETA_CONFIG.minTravelMinutes;

  if (!Number.isFinite(speedKmh) || speedKmh <= 0) {
    throw new Error(`Invalid deliverySpeedKmh: ${speedKmh}`);
  }
  const distanceKm = haversineKm(from, to) * roadFactor;
  const minutes = Math.ceil((distanceKm / speedKmh) * 60);
  return Math.max(minTravel, minutes);
}

/**
 * Delivery ETA (minutes) = prepMinutes + travelMinutes.
 */
export function calculateEtaMinutes(
  prepMinutes: number,
  from: GeoPoint,
  to: GeoPoint,
  options: EtaOptions = {},
): number {
  if (!Number.isFinite(prepMinutes) || prepMinutes < 0) {
    throw new Error(`Invalid prepMinutes: ${prepMinutes}`);
  }
  return Math.ceil(prepMinutes) + calculateTravelMinutes(from, to, options);
}
