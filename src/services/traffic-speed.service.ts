/**
 * Traffic Speed Bands Service
 * Handles fetching and parsing traffic speed data from LTA DataMall API v4
 */

import { getLTAClient } from '../api/lta-client';
import { TrafficSpeedBandRaw, TrafficSpeedBandParsed, GeoLocation } from '../types/lta-api.types';

const TRAFFIC_SPEED_BANDS_ENDPOINT = '/v4/TrafficSpeedBands';

// Speed band to average speed mapping (km/h)
const SPEED_BAND_AVERAGES: Record<number, number> = {
  1: 5,   // 0-10 km/h (severe congestion)
  2: 15,  // 10-20 km/h
  3: 25,  // 20-30 km/h
  4: 35,  // 30-40 km/h
  5: 45,  // 40-50 km/h
  6: 55,  // 50-60 km/h
  7: 65,  // 60-70 km/h
  8: 75,  // 70+ km/h (free flow)
};

export class TrafficSpeedService {
  private cachedSpeedBands: TrafficSpeedBandParsed[] = [];
  private lastFetchTime: Date | null = null;
  private spatialIndex: Map<string, TrafficSpeedBandParsed[]> = new Map();

  /**
   * Fetch all traffic speed band data
   */
  async fetchAllSpeedBands(): Promise<TrafficSpeedBandParsed[]> {
    const client = getLTAClient();

    try {
      const rawData = await client.fetchAllPaginated<TrafficSpeedBandRaw>(
        TRAFFIC_SPEED_BANDS_ENDPOINT
      );

      const parsedData = rawData.map((band) => this.parseSpeedBand(band));

      // Update cache and spatial index
      this.cachedSpeedBands = parsedData;
      this.lastFetchTime = new Date();
      this.buildSpatialIndex(parsedData);

      console.log(`[Traffic Speed] Fetched ${parsedData.length} speed band records`);
      return parsedData;
    } catch (error) {
      console.error('[Traffic Speed] Failed to fetch speed bands:', error);
      // Return cached data if available
      if (this.cachedSpeedBands.length > 0) {
        console.warn('[Traffic Speed] Returning cached data due to fetch failure');
        return this.cachedSpeedBands;
      }
      throw error;
    }
  }

  /**
   * Get cached speed bands if available and fresh
   */
  getCachedSpeedBands(): TrafficSpeedBandParsed[] | null {
    if (!this.lastFetchTime) {
      return null;
    }

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    if (this.lastFetchTime < fiveMinutesAgo) {
      return null;
    }

    return this.cachedSpeedBands;
  }

  /**
   * Get average speed for roads near a location
   * Returns weighted average based on proximity
   */
  getAverageSpeedNear(location: GeoLocation, radiusKm: number = 2): number {
    const nearbyBands = this.getSpeedBandsNear(location, radiusKm);

    if (nearbyBands.length === 0) {
      // Default to moderate speed if no data
      return 40;
    }

    // Calculate distance-weighted average speed
    let totalWeight = 0;
    let weightedSpeed = 0;

    for (const band of nearbyBands) {
      // Calculate distance to road segment midpoint
      const midLat = (band.startLat + band.endLat) / 2;
      const midLon = (band.startLon + band.endLon) / 2;
      const distance = this.haversineDistance(location, { latitude: midLat, longitude: midLon });

      // Inverse distance weighting
      const weight = 1 / Math.max(distance, 0.1);
      totalWeight += weight;
      weightedSpeed += band.averageSpeed * weight;
    }

    return weightedSpeed / totalWeight;
  }

  /**
   * Get speed bands near a location
   */
  getSpeedBandsNear(location: GeoLocation, radiusKm: number = 2): TrafficSpeedBandParsed[] {
    const gridKey = this.getGridKey(location.latitude, location.longitude);
    const nearbyKeys = this.getAdjacentGridKeys(gridKey);

    const candidates: TrafficSpeedBandParsed[] = [];
    for (const key of nearbyKeys) {
      const bands = this.spatialIndex.get(key);
      if (bands) {
        candidates.push(...bands);
      }
    }

    // Filter by actual distance
    return candidates.filter((band) => {
      const midLat = (band.startLat + band.endLat) / 2;
      const midLon = (band.startLon + band.endLon) / 2;
      const distance = this.haversineDistance(location, { latitude: midLat, longitude: midLon });
      return distance <= radiusKm;
    });
  }

  /**
   * Estimate travel time between two points based on traffic conditions
   */
  estimateTravelTime(from: GeoLocation, to: GeoLocation): number {
    const distanceKm = this.haversineDistance(from, to);

    // Sample speed at multiple points along the route
    const samples = 5;
    let totalSpeed = 0;

    for (let i = 0; i <= samples; i++) {
      const ratio = i / samples;
      const samplePoint: GeoLocation = {
        latitude: from.latitude + (to.latitude - from.latitude) * ratio,
        longitude: from.longitude + (to.longitude - from.longitude) * ratio,
      };
      totalSpeed += this.getAverageSpeedNear(samplePoint, 1);
    }

    const avgSpeed = totalSpeed / (samples + 1);

    // Calculate time in minutes (distance / speed * 60)
    const travelTimeMinutes = (distanceKm / avgSpeed) * 60;

    // Add buffer for traffic lights, turns, etc. (20% overhead)
    return Math.round(travelTimeMinutes * 1.2);
  }

  /**
   * Get congestion level description
   */
  getCongestionLevel(avgSpeed: number): 'Free Flow' | 'Light' | 'Moderate' | 'Heavy' | 'Severe' {
    if (avgSpeed >= 60) return 'Free Flow';
    if (avgSpeed >= 45) return 'Light';
    if (avgSpeed >= 30) return 'Moderate';
    if (avgSpeed >= 15) return 'Heavy';
    return 'Severe';
  }

  /**
   * Parse raw speed band data
   */
  private parseSpeedBand(raw: TrafficSpeedBandRaw): TrafficSpeedBandParsed {
    const minSpeed = parseFloat(raw.MinimumSpeed) || 0;
    const maxSpeed = parseFloat(raw.MaximumSpeed) || 0;

    return {
      linkId: raw.LinkID,
      roadName: raw.RoadName,
      roadCategory: raw.RoadCategory,
      speedBand: raw.SpeedBand,
      minimumSpeed: minSpeed,
      maximumSpeed: maxSpeed,
      averageSpeed: SPEED_BAND_AVERAGES[raw.SpeedBand] || (minSpeed + maxSpeed) / 2,
      startLon: parseFloat(raw.StartLon) || 0,
      startLat: parseFloat(raw.StartLat) || 0,
      endLon: parseFloat(raw.EndLon) || 0,
      endLat: parseFloat(raw.EndLat) || 0,
    };
  }

  /**
   * Build spatial index for fast nearby lookups
   * Uses grid-based indexing with ~1km cells
   */
  private buildSpatialIndex(bands: TrafficSpeedBandParsed[]): void {
    this.spatialIndex.clear();

    for (const band of bands) {
      // Index by midpoint of road segment
      const midLat = (band.startLat + band.endLat) / 2;
      const midLon = (band.startLon + band.endLon) / 2;
      const key = this.getGridKey(midLat, midLon);

      if (!this.spatialIndex.has(key)) {
        this.spatialIndex.set(key, []);
      }
      this.spatialIndex.get(key)!.push(band);
    }
  }

  /**
   * Get grid key for spatial indexing (~1km cells)
   */
  private getGridKey(lat: number, lon: number): string {
    // ~0.01 degrees ≈ 1km at Singapore's latitude
    const latKey = Math.floor(lat * 100);
    const lonKey = Math.floor(lon * 100);
    return `${latKey},${lonKey}`;
  }

  /**
   * Get adjacent grid keys for spatial queries
   */
  private getAdjacentGridKeys(key: string): string[] {
    const [latKey, lonKey] = key.split(',').map(Number);
    const keys: string[] = [];

    for (let dLat = -2; dLat <= 2; dLat++) {
      for (let dLon = -2; dLon <= 2; dLon++) {
        keys.push(`${latKey + dLat},${lonKey + dLon}`);
      }
    }

    return keys;
  }

  /**
   * Calculate haversine distance between two points in km
   */
  private haversineDistance(from: GeoLocation, to: GeoLocation): number {
    const R = 6371; // Earth's radius in km
    const dLat = this.toRad(to.latitude - from.latitude);
    const dLon = this.toRad(to.longitude - from.longitude);

    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(this.toRad(from.latitude)) *
        Math.cos(this.toRad(to.latitude)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  private toRad(deg: number): number {
    return deg * (Math.PI / 180);
  }

  getLastFetchTime(): Date | null {
    return this.lastFetchTime;
  }
}

// Singleton instance
let serviceInstance: TrafficSpeedService | null = null;

export function getTrafficSpeedService(): TrafficSpeedService {
  if (!serviceInstance) {
    serviceInstance = new TrafficSpeedService();
  }
  return serviceInstance;
}
