/**
 * Traffic Incidents Service
 * Handles fetching and parsing traffic incident data from LTA DataMall API
 */

import { getLTAClient } from '../api/lta-client';
import { TrafficIncidentRaw, TrafficIncidentParsed, GeoLocation } from '../types/lta-api.types';

const TRAFFIC_INCIDENTS_ENDPOINT = '/TrafficIncidents';

// Incident type to impact radius mapping (km)
const INCIDENT_IMPACT_RADIUS: Record<string, number> = {
  'Accident': 1.5,
  'Road Work': 0.5,
  'Vehicle breakdown': 0.3,
  'Weather': 3.0,
  'Obstacle': 0.3,
  'Road Block': 1.0,
  'Heavy Traffic': 2.0,
  'Misc.': 0.5,
  'Diversion': 1.0,
  'Unattended Vehicle': 0.2,
};

// Incident type to delay multiplier mapping
const INCIDENT_DELAY_MULTIPLIER: Record<string, number> = {
  'Accident': 2.0,
  'Road Work': 1.3,
  'Vehicle breakdown': 1.2,
  'Weather': 1.5,
  'Obstacle': 1.3,
  'Road Block': 3.0,
  'Heavy Traffic': 1.5,
  'Misc.': 1.2,
  'Diversion': 1.4,
  'Unattended Vehicle': 1.1,
};

export class TrafficIncidentsService {
  private cachedIncidents: TrafficIncidentParsed[] = [];
  private lastFetchTime: Date | null = null;
  private spatialIndex: Map<string, TrafficIncidentParsed[]> = new Map();

  /**
   * Fetch all traffic incidents
   */
  async fetchAllIncidents(): Promise<TrafficIncidentParsed[]> {
    const client = getLTAClient();

    try {
      const rawData = await client.fetch<TrafficIncidentRaw>(TRAFFIC_INCIDENTS_ENDPOINT);

      const parsedData = rawData.map((incident) => this.parseIncident(incident));

      // Update cache and spatial index
      this.cachedIncidents = parsedData;
      this.lastFetchTime = new Date();
      this.buildSpatialIndex(parsedData);

      console.log(`[Traffic Incidents] Fetched ${parsedData.length} incident records`);
      return parsedData;
    } catch (error) {
      console.error('[Traffic Incidents] Failed to fetch incidents:', error);
      // Return cached data if available
      if (this.cachedIncidents.length > 0) {
        console.warn('[Traffic Incidents] Returning cached data due to fetch failure');
        return this.cachedIncidents;
      }
      throw error;
    }
  }

  /**
   * Get cached incidents if available and fresh (within 2 minutes as per API spec)
   */
  getCachedIncidents(): TrafficIncidentParsed[] | null {
    if (!this.lastFetchTime) {
      return null;
    }

    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    if (this.lastFetchTime < twoMinutesAgo) {
      return null;
    }

    return this.cachedIncidents;
  }

  /**
   * Get incidents near a location
   */
  getIncidentsNear(location: GeoLocation, radiusKm: number = 3): TrafficIncidentParsed[] {
    const gridKey = this.getGridKey(location.latitude, location.longitude);
    const nearbyKeys = this.getAdjacentGridKeys(gridKey);

    const candidates: TrafficIncidentParsed[] = [];
    for (const key of nearbyKeys) {
      const incidents = this.spatialIndex.get(key);
      if (incidents) {
        candidates.push(...incidents);
      }
    }

    // Filter by actual distance
    return candidates.filter((incident) => {
      const distance = this.haversineDistance(location, {
        latitude: incident.latitude,
        longitude: incident.longitude,
      });
      return distance <= radiusKm;
    });
  }

  /**
   * Check if route is affected by incidents
   */
  getIncidentsAlongRoute(from: GeoLocation, to: GeoLocation): TrafficIncidentParsed[] {
    const affectedIncidents: TrafficIncidentParsed[] = [];

    // Sample points along the route
    const samples = 10;
    for (let i = 0; i <= samples; i++) {
      const ratio = i / samples;
      const samplePoint: GeoLocation = {
        latitude: from.latitude + (to.latitude - from.latitude) * ratio,
        longitude: from.longitude + (to.longitude - from.longitude) * ratio,
      };

      const nearbyIncidents = this.getIncidentsNear(samplePoint, 1);
      for (const incident of nearbyIncidents) {
        // Avoid duplicates
        if (!affectedIncidents.some((i) => i.message === incident.message)) {
          affectedIncidents.push(incident);
        }
      }
    }

    return affectedIncidents;
  }

  /**
   * Calculate delay multiplier based on nearby incidents
   */
  calculateDelayMultiplier(location: GeoLocation): number {
    const nearbyIncidents = this.getIncidentsNear(location, 2);

    if (nearbyIncidents.length === 0) {
      return 1.0;
    }

    // Get maximum delay multiplier from nearby incidents
    let maxMultiplier = 1.0;
    for (const incident of nearbyIncidents) {
      const multiplier = INCIDENT_DELAY_MULTIPLIER[incident.type] || 1.2;

      // Reduce multiplier based on distance
      const distance = this.haversineDistance(location, {
        latitude: incident.latitude,
        longitude: incident.longitude,
      });

      // Linear decay: full effect at 0km, no effect at 2km
      const distanceFactor = Math.max(0, 1 - distance / 2);
      const effectiveMultiplier = 1 + (multiplier - 1) * distanceFactor;

      maxMultiplier = Math.max(maxMultiplier, effectiveMultiplier);
    }

    return maxMultiplier;
  }

  /**
   * Parse raw incident data
   */
  private parseIncident(raw: TrafficIncidentRaw): TrafficIncidentParsed {
    const type = raw.Type;
    return {
      type,
      latitude: parseFloat(raw.Latitude) || 0,
      longitude: parseFloat(raw.Longitude) || 0,
      message: raw.Message,
      affectedRadius: INCIDENT_IMPACT_RADIUS[type] || 0.5,
    };
  }

  /**
   * Build spatial index for fast nearby lookups
   */
  private buildSpatialIndex(incidents: TrafficIncidentParsed[]): void {
    this.spatialIndex.clear();

    for (const incident of incidents) {
      const key = this.getGridKey(incident.latitude, incident.longitude);

      if (!this.spatialIndex.has(key)) {
        this.spatialIndex.set(key, []);
      }
      this.spatialIndex.get(key)!.push(incident);
    }
  }

  /**
   * Get grid key for spatial indexing (~1km cells)
   */
  private getGridKey(lat: number, lon: number): string {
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

    for (let dLat = -3; dLat <= 3; dLat++) {
      for (let dLon = -3; dLon <= 3; dLon++) {
        keys.push(`${latKey + dLat},${lonKey + dLon}`);
      }
    }

    return keys;
  }

  /**
   * Calculate haversine distance between two points in km
   */
  private haversineDistance(from: GeoLocation, to: GeoLocation): number {
    const R = 6371;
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
let serviceInstance: TrafficIncidentsService | null = null;

export function getTrafficIncidentsService(): TrafficIncidentsService {
  if (!serviceInstance) {
    serviceInstance = new TrafficIncidentsService();
  }
  return serviceInstance;
}
