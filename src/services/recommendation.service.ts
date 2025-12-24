/**
 * Charger Recommendation Service
 * Implements Time-to-Charge Score optimization algorithm
 *
 * Priority Order:
 * 1. Available chargers only
 * 2. Shortest traffic-adjusted ETA
 * 3. Higher charging speed (kW) as tie-breaker
 */

import { getEVChargingService, EVChargingService } from './ev-charging.service';
import { getTrafficSpeedService, TrafficSpeedService } from './traffic-speed.service';
import { getTrafficIncidentsService, TrafficIncidentsService } from './traffic-incidents.service';
import {
  GeoLocation,
  EVChargingPointParsed,
  ChargerRecommendation,
  UnifiedDataFeed,
  TrafficIncidentParsed,
} from '../types/lta-api.types';

/**
 * Time-to-Charge Score Calculation:
 *
 * Score = Traffic-Adjusted ETA + Availability Penalty
 *
 * Where:
 * - Traffic-Adjusted ETA = (Distance / Avg Speed) * Incident Delay Multiplier * 60 (minutes)
 * - Availability Penalty:
 *   - Available: 0 (no penalty)
 *   - Occupied: +60 minutes (estimated wait time)
 *   - Not Available: +999 (effectively removed)
 *
 * Lower score = Better recommendation
 */

const AVAILABILITY_PENALTIES: Record<string, number> = {
  'Available': 0,
  'Occupied': 60,      // Assume 60 min average wait
  'Not Available': 999, // Effectively exclude
  'Unknown': 30,        // Conservative estimate
};

export class RecommendationService {
  private evService: EVChargingService;
  private speedService: TrafficSpeedService;
  private incidentsService: TrafficIncidentsService;

  constructor() {
    this.evService = getEVChargingService();
    this.speedService = getTrafficSpeedService();
    this.incidentsService = getTrafficIncidentsService();
  }

  /**
   * Get charger recommendations for a user location
   */
  async getRecommendations(
    userLocation: GeoLocation,
    options: {
      maxResults?: number;
      maxDistanceKm?: number;
      includeOccupied?: boolean;
      minChargingSpeedKW?: number;
      preferredPowerType?: 'AC' | 'DC';
    } = {}
  ): Promise<UnifiedDataFeed> {
    const {
      maxResults = 20,
      maxDistanceKm = 15,
      includeOccupied = true,
      minChargingSpeedKW = 0,
      preferredPowerType,
    } = options;

    // Fetch all data in parallel
    const [chargers, speedBands, incidents] = await Promise.all([
      this.getChargers(),
      this.getSpeedBands(),
      this.getIncidents(),
    ]);

    // Build recommendations
    const recommendations: ChargerRecommendation[] = [];

    for (const charger of chargers) {
      // Calculate distance
      const distanceKm = this.haversineDistance(userLocation, {
        latitude: charger.latitude,
        longitude: charger.longitude,
      });

      // Skip if too far
      if (distanceKm > maxDistanceKm) {
        continue;
      }

      // Process each charging point at this location
      for (const cp of charger.chargingPoints) {
        // Skip if below minimum charging speed
        if (cp.chargingSpeedKW < minChargingSpeedKW) {
          continue;
        }

        // Skip if power type doesn't match preference
        if (preferredPowerType && cp.powerType !== preferredPowerType && cp.powerType !== 'Unknown') {
          continue;
        }

        // Skip unavailable unless including occupied
        if (!includeOccupied && cp.status !== 'Available') {
          continue;
        }

        // Skip completely unavailable chargers
        if (cp.status === 'Not Available') {
          continue;
        }

        // Calculate traffic-adjusted ETA
        const trafficAdjustedETA = this.calculateTrafficAdjustedETA(
          userLocation,
          { latitude: charger.latitude, longitude: charger.longitude },
          distanceKm
        );

        // Get nearby incidents
        const nearbyIncidents = this.incidentsService.getIncidentsNear(
          { latitude: charger.latitude, longitude: charger.longitude },
          2
        );

        // Get congestion level
        const avgSpeed = this.speedService.getAverageSpeedNear(
          { latitude: charger.latitude, longitude: charger.longitude },
          2
        );
        const congestionLevel = this.speedService.getCongestionLevel(avgSpeed);

        // Calculate Time-to-Charge Score
        const timeToChargeScore = this.calculateTimeToChargeScore(
          trafficAdjustedETA,
          cp.status,
          cp.chargingSpeedKW
        );

        recommendations.push({
          locationId: charger.locationId,
          name: charger.name,
          address: charger.address,
          operator: charger.operator,
          latitude: charger.latitude,
          longitude: charger.longitude,
          plugType: cp.plugType,
          powerType: cp.powerType,
          chargingSpeedKW: cp.chargingSpeedKW,
          status: cp.status,
          availableSlots: cp.availableCount,
          totalSlots: cp.totalCount,
          distanceKm: Math.round(distanceKm * 100) / 100,
          trafficAdjustedETAMinutes: trafficAdjustedETA,
          timeToChargeScore,
          nearbyIncidents,
          congestionLevel,
        });
      }
    }

    // Sort by Time-to-Charge Score (lower is better)
    recommendations.sort((a, b) => {
      // Primary: Available chargers first
      if (a.status === 'Available' && b.status !== 'Available') return -1;
      if (b.status === 'Available' && a.status !== 'Available') return 1;

      // Secondary: Time-to-Charge Score
      if (a.timeToChargeScore !== b.timeToChargeScore) {
        return a.timeToChargeScore - b.timeToChargeScore;
      }

      // Tertiary: Higher charging speed
      return b.chargingSpeedKW - a.chargingSpeedKW;
    });

    // Limit results
    const limitedRecommendations = recommendations.slice(0, maxResults);

    // Build unified feed
    return this.buildUnifiedFeed(userLocation, limitedRecommendations, chargers, speedBands, incidents);
  }

  /**
   * Calculate traffic-adjusted ETA in minutes
   */
  private calculateTrafficAdjustedETA(
    from: GeoLocation,
    to: GeoLocation,
    distanceKm: number
  ): number {
    // Get base travel time from traffic speed service
    const baseTravelTime = this.speedService.estimateTravelTime(from, to);

    // Get incident delay multiplier
    const incidentMultiplier = this.incidentsService.calculateDelayMultiplier(to);

    // Apply incident delay
    const adjustedTime = Math.round(baseTravelTime * incidentMultiplier);

    return adjustedTime;
  }

  /**
   * Calculate Time-to-Charge Score
   * Lower score = better recommendation
   */
  private calculateTimeToChargeScore(
    etaMinutes: number,
    status: string,
    chargingSpeedKW: number
  ): number {
    // Base score is ETA
    let score = etaMinutes;

    // Add availability penalty
    score += AVAILABILITY_PENALTIES[status] || 30;

    // Slight bonus for faster chargers (0.1 points per kW)
    // This acts as a tie-breaker for chargers with similar ETA
    score -= chargingSpeedKW * 0.1;

    return Math.round(score * 10) / 10;
  }

  /**
   * Get chargers (from cache or fetch)
   */
  private async getChargers(): Promise<EVChargingPointParsed[]> {
    const cached = this.evService.getCachedChargers();
    if (cached) {
      return cached;
    }
    return this.evService.fetchAllChargers();
  }

  /**
   * Get speed bands (from cache or fetch)
   */
  private async getSpeedBands(): Promise<void> {
    const cached = this.speedService.getCachedSpeedBands();
    if (!cached) {
      await this.speedService.fetchAllSpeedBands();
    }
  }

  /**
   * Get incidents (from cache or fetch)
   */
  private async getIncidents(): Promise<TrafficIncidentParsed[]> {
    const cached = this.incidentsService.getCachedIncidents();
    if (cached) {
      return cached;
    }
    return this.incidentsService.fetchAllIncidents();
  }

  /**
   * Build unified data feed
   */
  private buildUnifiedFeed(
    userLocation: GeoLocation,
    recommendations: ChargerRecommendation[],
    allChargers: EVChargingPointParsed[],
    _speedBands: void,
    incidents: TrafficIncidentParsed[]
  ): UnifiedDataFeed {
    const availableCount = recommendations.filter((r) => r.status === 'Available').length;

    return {
      timestamp: new Date().toISOString(),
      userLocation,
      recommendations,
      metadata: {
        totalChargersFound: allChargers.length,
        availableChargersCount: availableCount,
        trafficDataPoints: this.speedService.getCachedSpeedBands()?.length || 0,
        activeIncidents: incidents.length,
        lastUpdated: {
          evChargers: this.evService.getLastFetchTime()?.toISOString() || 'N/A',
          trafficSpeedBands: this.speedService.getLastFetchTime()?.toISOString() || 'N/A',
          trafficIncidents: this.incidentsService.getLastFetchTime()?.toISOString() || 'N/A',
        },
      },
    };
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
}

// Singleton instance
let serviceInstance: RecommendationService | null = null;

export function getRecommendationService(): RecommendationService {
  if (!serviceInstance) {
    serviceInstance = new RecommendationService();
  }
  return serviceInstance;
}
