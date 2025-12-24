/**
 * EV Charging Points Service
 * Handles fetching and parsing EV charger data from LTA DataMall API
 */

import { getLTAClient } from '../api/lta-client';
import {
  EVChargingPointRaw,
  EVChargingPointParsed,
  ParsedChargingPoint,
  EVChargerStatus,
  EVChargerStatusString,
  ChargingPoint,
} from '../types/lta-api.types';

const EV_CHARGING_ENDPOINT = '/EVChargingPoints';

// Real Singapore postal codes distributed across the island
// These are actual postal codes in areas likely to have EV chargers
const SINGAPORE_POSTAL_CODES = [
  // Central / Orchard / Downtown
  '238801', '179103', '018956', '039393', '048621', '068912', '098585',
  // East
  '449269', '460001', '486025', '519599', '534167', '545078', '528833',
  // West
  '608549', '619545', '628371', '639798', '658065', '677743', '689527',
  // North
  '507665', '518425', '534203', '545024', '556741', '567739', '577178',
  // Northeast
  '538766', '545063', '556082', '567720', '574943', '577197', '730001',
  // Jurong
  '608526', '609606', '619540', '628974', '637551', '648321', '658713',
  // Woodlands / Sembawang
  '730101', '738078', '750001', '758053', '768102', '786001',
  // Changi / Tampines
  '485996', '498793', '509680', '520101', '529510', '539668',
  // Bukit Timah / Holland
  '267951', '278628', '288780', '298189', '309433', '319260',
  // Queenstown / Buona Vista
  '117417', '118556', '139951', '149547', '158828',
  // Toa Payoh / Bishan
  '310101', '319258', '329563', '349245', '359426', '369600',
  // Serangoon / Hougang
  '534053', '536159', '538766', '540101', '545080', '550101',
  // Bedok / Marine Parade
  '440001', '449360', '458364', '460111', '467360', '479059',
  // Clementi / West Coast
  '120001', '127363', '129588', '138668', '609601', '619535',
];

export class EVChargingService {
  private cachedChargers: Map<string, EVChargingPointParsed> = new Map();
  private lastFetchTime: Date | null = null;

  /**
   * Fetch EV chargers for a specific postal code
   */
  async fetchByPostalCode(postalCode: string): Promise<EVChargingPointParsed[]> {
    const client = getLTAClient();

    try {
      const rawData = await client.fetch<EVChargingPointRaw>(EV_CHARGING_ENDPOINT, {
        PostalCode: postalCode,
      });

      return rawData.map((charger) => this.parseCharger(charger));
    } catch (error) {
      console.error(`[EV Charging] Failed to fetch chargers for postal code ${postalCode}:`, error);
      return [];
    }
  }

  /**
   * Fetch all EV chargers across Singapore
   * Queries multiple postal codes distributed across the island
   */
  async fetchAllChargers(): Promise<EVChargingPointParsed[]> {
    const client = getLTAClient();
    const allChargers = new Map<string, EVChargingPointParsed>();
    let successCount = 0;
    let failCount = 0;

    // Fetch chargers from real postal codes across Singapore
    const fetchPromises = SINGAPORE_POSTAL_CODES.map(async (postalCode) => {
      try {
        const rawData = await client.fetch<EVChargingPointRaw>(EV_CHARGING_ENDPOINT, {
          PostalCode: postalCode,
        });

        if (rawData.length > 0) {
          successCount++;
        }
        return rawData.map((charger) => this.parseCharger(charger));
      } catch (error) {
        failCount++;
        const errMsg = error instanceof Error ? error.message : String(error);
        // Only log first few errors to avoid spam
        if (failCount <= 3) {
          console.warn(`[EV Charging] Postal code ${postalCode} failed: ${errMsg}`);
        }
        return [];
      }
    });

    // Execute with concurrency limit to avoid rate limiting
    const results = await this.executeWithConcurrency(fetchPromises, 10);

    // Deduplicate by locationId
    for (const chargerList of results) {
      for (const charger of chargerList) {
        if (!allChargers.has(charger.locationId)) {
          allChargers.set(charger.locationId, charger);
        }
      }
    }

    // Update cache
    this.cachedChargers = allChargers;
    this.lastFetchTime = new Date();

    console.log(`[EV Charging] Fetched ${allChargers.size} unique charging locations`);

    return Array.from(allChargers.values());
  }

  /**
   * Get cached chargers if available and fresh (within 5 minutes)
   */
  getCachedChargers(): EVChargingPointParsed[] | null {
    if (!this.lastFetchTime) {
      return null;
    }

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    if (this.lastFetchTime < fiveMinutesAgo) {
      return null;
    }

    return Array.from(this.cachedChargers.values());
  }

  /**
   * Parse raw charger data into structured format
   * Handles variations in API response structure
   */
  private parseCharger(raw: any): EVChargingPointParsed {
    const chargingPoints = Array.isArray(raw.chargingPoints)
      ? raw.chargingPoints.map((cp: any) => this.parseChargingPoint(cp))
      : [];

    return {
      locationId: raw.locationId || '',
      name: raw.name || '',
      address: raw.address || '',
      latitude: parseFloat(raw.latitude) || 0,
      longitude: parseFloat(raw.longitude) || 0,
      operator: this.extractOperator(raw.name || ''),
      chargingPoints,
    };
  }

  /**
   * Parse individual charging point
   * Handles variations in API response structure
   */
  private parseChargingPoint(cp: any): ParsedChargingPoint {
    // Get plug type info - handle both array and direct properties
    let plugType = 'Unknown';
    let powerRating = '';
    let chargingSpeed = '';

    if (Array.isArray(cp.plugTypes) && cp.plugTypes.length > 0) {
      const plugInfo = cp.plugTypes[0];
      plugType = plugInfo.plugType || 'Unknown';
      powerRating = plugInfo.powerRating || '';
      chargingSpeed = plugInfo.chargingSpeed || '';
    } else if (cp.plugType) {
      // Direct properties on charging point
      plugType = cp.plugType;
      powerRating = cp.powerRating || '';
      chargingSpeed = cp.chargingSpeed || '';
    }

    // Count available/occupied/total slots
    let availableCount = 0;
    let occupiedCount = 0;
    let totalCount = 0;

    // Handle evIds if it exists as an array
    if (Array.isArray(cp.evIds)) {
      for (const ev of cp.evIds) {
        if (ev.status === EVChargerStatus.AVAILABLE || ev.status === 1) {
          availableCount++;
        } else if (ev.status === EVChargerStatus.OCCUPIED || ev.status === 0) {
          occupiedCount++;
        }
        totalCount++;
      }
    } else if (cp.status !== undefined) {
      // Fallback: use direct status on charging point
      totalCount = 1;
      if (cp.status === EVChargerStatus.AVAILABLE || cp.status === 1 || cp.status === '1') {
        availableCount = 1;
      } else if (cp.status === EVChargerStatus.OCCUPIED || cp.status === 0 || cp.status === '0') {
        occupiedCount = 1;
      }
    }

    const status = this.determineOverallStatus(availableCount, occupiedCount, totalCount);

    return {
      chargingPointId: cp.chargingPointId || cp.id || '',
      plugType,
      powerRating,
      chargingSpeed,
      powerType: this.determinePowerType(powerRating, plugType),
      chargingSpeedKW: this.parseChargingSpeed(chargingSpeed || powerRating),
      status,
      availableCount,
      occupiedCount,
      totalCount: totalCount || 1,
    };
  }

  /**
   * Determine overall status of charging point
   */
  private determineOverallStatus(
    available: number,
    occupied: number,
    total: number
  ): EVChargerStatusString {
    if (available > 0) {
      return 'Available';
    }
    if (occupied > 0) {
      return 'Occupied';
    }
    if (total === 0) {
      return 'Unknown';
    }
    return 'Not Available';
  }

  /**
   * Determine if charger is AC or DC based on power rating and plug type
   */
  private determinePowerType(powerRating: string, plugType: string): 'AC' | 'DC' | 'Unknown' {
    const rating = powerRating.toUpperCase();
    const plug = plugType.toUpperCase();

    // DC indicators
    if (rating.includes('DC') || plug.includes('CCS') || plug.includes('CHADEMO')) {
      return 'DC';
    }

    // AC indicators
    if (rating.includes('AC') || plug.includes('TYPE 2') || plug.includes('TYPE2')) {
      return 'AC';
    }

    // Infer from power level (DC typically > 22kW)
    const kw = this.parseChargingSpeed(powerRating);
    if (kw > 22) {
      return 'DC';
    }
    if (kw > 0) {
      return 'AC';
    }

    return 'Unknown';
  }

  /**
   * Parse charging speed string to kW number
   */
  private parseChargingSpeed(speed: string): number {
    if (!speed) return 0;

    // Extract numeric value from strings like "22kW", "50 kW", "7.4kW"
    const match = speed.match(/(\d+(?:\.\d+)?)\s*(?:kw|kW|KW)?/i);
    if (match) {
      return parseFloat(match[1]);
    }

    return 0;
  }

  /**
   * Extract operator name from charger name/location
   */
  private extractOperator(name: string): string {
    const upperName = name.toUpperCase();

    // Known operators in Singapore
    const operators: Record<string, string> = {
      'SP GROUP': 'SP Group',
      'SHELL': 'Shell',
      'BLUSG': 'BluSG',
      'CHARGE+': 'Charge+',
      'GREENLOTS': 'Greenlots',
      'ELECTRIFY': 'Electrify',
      'TESLA': 'Tesla',
      'CDG': 'CDG ENGIE',
      'ENGIE': 'CDG ENGIE',
    };

    for (const [key, value] of Object.entries(operators)) {
      if (upperName.includes(key)) {
        return value;
      }
    }

    return 'Unknown';
  }

  /**
   * Execute promises with concurrency limit
   */
  private async executeWithConcurrency<T>(
    promises: Promise<T>[],
    concurrency: number
  ): Promise<T[]> {
    const results: T[] = [];
    const executing: Promise<void>[] = [];

    for (const promise of promises) {
      const p = promise.then((result) => {
        results.push(result);
      });

      executing.push(p);

      if (executing.length >= concurrency) {
        await Promise.race(executing);
        // Remove completed promises
        const completed = executing.filter((e) => {
          // Check if promise is settled
          let settled = false;
          e.then(() => { settled = true; }).catch(() => { settled = true; });
          return !settled;
        });
        executing.length = 0;
        executing.push(...completed);
      }
    }

    await Promise.all(executing);
    return results;
  }

  /**
   * Get last fetch timestamp
   */
  getLastFetchTime(): Date | null {
    return this.lastFetchTime;
  }
}

// Singleton instance
let serviceInstance: EVChargingService | null = null;

export function getEVChargingService(): EVChargingService {
  if (!serviceInstance) {
    serviceInstance = new EVChargingService();
  }
  return serviceInstance;
}
