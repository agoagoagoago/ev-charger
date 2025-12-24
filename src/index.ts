/**
 * EV Charger Data Engine
 * Production-ready Node.js + TypeScript integration for Singapore EV charging optimization
 *
 * Features:
 * - LTA DataMall API integration (EV Chargers, Traffic Speed Bands, Traffic Incidents)
 * - Time-to-Charge Score optimization algorithm
 * - Automatic data polling with node-cron
 * - Graceful error handling with partial degradation
 * - Unified JSON feed output for frontend consumption
 *
 * Environment Variables:
 * - LTA_ACCOUNT_KEY: Required. Your LTA DataMall API account key
 *
 * Usage:
 *   npm run build && npm start
 *   # or for development:
 *   npm run dev
 */

// Load environment variables from .env file
import 'dotenv/config';

import { getLTAClient } from './api/lta-client';
import { getPollingService } from './services/polling.service';
import { getRecommendationService } from './services/recommendation.service';
import { GeoLocation, UnifiedDataFeed } from './types/lta-api.types';

// Default user location: Singapore central (Orchard Road area)
const DEFAULT_LOCATION: GeoLocation = {
  latitude: 1.3048,
  longitude: 103.8318,
};

/**
 * Main application class
 */
class EVChargerDataEngine {
  private pollingService = getPollingService();
  private recommendationService = getRecommendationService();
  private isInitialized = false;

  /**
   * Initialize the data engine
   */
  async initialize(): Promise<void> {
    console.log('='.repeat(60));
    console.log('EV Charger Data Engine - Singapore');
    console.log('='.repeat(60));
    console.log('');

    // Validate API key
    try {
      getLTAClient();
      console.log('[Init] LTA DataMall API client initialized');
    } catch (error) {
      console.error('[Init] Failed to initialize API client:', error);
      console.error('');
      console.error('Please set the LTA_ACCOUNT_KEY environment variable:');
      console.error('  Windows: set LTA_ACCOUNT_KEY=your_key_here');
      console.error('  Linux/Mac: export LTA_ACCOUNT_KEY=your_key_here');
      console.error('');
      process.exit(1);
    }

    // Start polling service
    await this.pollingService.start();

    this.isInitialized = true;
    console.log('');
    console.log('[Init] Data engine initialized successfully');
    console.log('');
  }

  /**
   * Get charger recommendations for a location
   */
  async getRecommendations(
    location: GeoLocation = DEFAULT_LOCATION,
    options?: {
      maxResults?: number;
      maxDistanceKm?: number;
      includeOccupied?: boolean;
      minChargingSpeedKW?: number;
      preferredPowerType?: 'AC' | 'DC';
    }
  ): Promise<UnifiedDataFeed> {
    if (!this.isInitialized) {
      throw new Error('Data engine not initialized. Call initialize() first.');
    }

    return this.recommendationService.getRecommendations(location, options);
  }

  /**
   * Get current polling status
   */
  getPollingStatus() {
    return this.pollingService.getStatus();
  }

  /**
   * Force refresh all data
   */
  async forceRefresh(): Promise<void> {
    await this.pollingService.forceRefresh();
  }

  /**
   * Stop the data engine
   */
  stop(): void {
    this.pollingService.stop();
    this.isInitialized = false;
    console.log('[Engine] Data engine stopped');
  }
}

/**
 * Format recommendations for console output
 */
function formatRecommendationsForConsole(feed: UnifiedDataFeed): void {
  console.log('');
  console.log('='.repeat(80));
  console.log('EV CHARGER RECOMMENDATIONS');
  console.log('='.repeat(80));
  console.log(`Timestamp: ${feed.timestamp}`);
  console.log(`User Location: ${feed.userLocation.latitude.toFixed(4)}, ${feed.userLocation.longitude.toFixed(4)}`);
  console.log('');
  console.log(`Total Chargers Found: ${feed.metadata.totalChargersFound}`);
  console.log(`Available Chargers: ${feed.metadata.availableChargersCount}`);
  console.log(`Active Traffic Incidents: ${feed.metadata.activeIncidents}`);
  console.log(`Traffic Data Points: ${feed.metadata.trafficDataPoints}`);
  console.log('');
  console.log('-'.repeat(80));
  console.log('TOP RECOMMENDATIONS:');
  console.log('-'.repeat(80));

  for (let i = 0; i < Math.min(10, feed.recommendations.length); i++) {
    const rec = feed.recommendations[i];
    console.log('');
    console.log(`#${i + 1} ${rec.name}`);
    console.log(`   Address: ${rec.address}`);
    console.log(`   Operator: ${rec.operator}`);
    console.log(`   Status: ${rec.status} (${rec.availableSlots}/${rec.totalSlots} slots)`);
    console.log(`   Plug Type: ${rec.plugType}`);
    console.log(`   Power: ${rec.powerType} @ ${rec.chargingSpeedKW}kW`);
    console.log(`   Distance: ${rec.distanceKm}km`);
    console.log(`   Traffic-Adjusted ETA: ${rec.trafficAdjustedETAMinutes} min`);
    console.log(`   Congestion: ${rec.congestionLevel}`);
    console.log(`   Time-to-Charge Score: ${rec.timeToChargeScore}`);
    console.log(`   Location: ${rec.latitude.toFixed(4)}, ${rec.longitude.toFixed(4)}`);

    if (rec.nearbyIncidents.length > 0) {
      console.log(`   ⚠️ Nearby Incidents: ${rec.nearbyIncidents.length}`);
      for (const incident of rec.nearbyIncidents.slice(0, 2)) {
        console.log(`      - ${incident.type}: ${incident.message.slice(0, 50)}...`);
      }
    }
  }

  console.log('');
  console.log('='.repeat(80));
  console.log('');
}

/**
 * Main entry point
 */
async function main(): Promise<void> {
  const engine = new EVChargerDataEngine();

  // Handle graceful shutdown
  process.on('SIGINT', () => {
    console.log('');
    console.log('Received SIGINT, shutting down...');
    engine.stop();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    console.log('');
    console.log('Received SIGTERM, shutting down...');
    engine.stop();
    process.exit(0);
  });

  try {
    // Initialize engine
    await engine.initialize();

    // Get recommendations for default location
    console.log('[Demo] Getting recommendations for Orchard Road area...');
    const recommendations = await engine.getRecommendations(DEFAULT_LOCATION, {
      maxResults: 20,
      maxDistanceKm: 10,
      includeOccupied: true,
    });

    // Display results
    formatRecommendationsForConsole(recommendations);

    // Output JSON feed
    console.log('UNIFIED JSON FEED:');
    console.log('-'.repeat(80));
    console.log(JSON.stringify(recommendations, null, 2));
    console.log('-'.repeat(80));
    console.log('');

    // Keep running for continuous polling
    console.log('[Engine] Data engine running. Press Ctrl+C to stop.');
    console.log('[Engine] Data will be refreshed automatically:');
    console.log('         - EV Chargers: Every 5 minutes');
    console.log('         - Traffic Speed Bands: Every 5 minutes');
    console.log('         - Traffic Incidents: Every 2 minutes');
    console.log('');

  } catch (error) {
    console.error('[Error] Failed to start data engine:', error);
    engine.stop();
    process.exit(1);
  }
}

// Export for external use
export { EVChargerDataEngine };
export * from './types/lta-api.types';
export { getRecommendationService } from './services/recommendation.service';
export { getPollingService } from './services/polling.service';
export { getEVChargingService } from './services/ev-charging.service';
export { getTrafficSpeedService } from './services/traffic-speed.service';
export { getTrafficIncidentsService } from './services/traffic-incidents.service';

// Run if executed directly
main().catch(console.error);
