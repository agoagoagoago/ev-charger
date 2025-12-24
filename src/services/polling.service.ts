/**
 * Data Polling Service
 * Uses node-cron to periodically refresh data from LTA DataMall APIs
 *
 * Polling Schedule:
 * - EV Chargers: Every 5 minutes
 * - Traffic Speed Bands: Every 5 minutes
 * - Traffic Incidents: Every 2 minutes (more frequent as per API spec)
 */

import cron from 'node-cron';
import { getEVChargingService } from './ev-charging.service';
import { getTrafficSpeedService } from './traffic-speed.service';
import { getTrafficIncidentsService } from './traffic-incidents.service';

export interface PollingStatus {
  isRunning: boolean;
  lastPollTimes: {
    evChargers: Date | null;
    trafficSpeedBands: Date | null;
    trafficIncidents: Date | null;
  };
  errors: {
    evChargers: string | null;
    trafficSpeedBands: string | null;
    trafficIncidents: string | null;
  };
}

export class PollingService {
  private evChargerTask: cron.ScheduledTask | null = null;
  private speedBandsTask: cron.ScheduledTask | null = null;
  private incidentsTask: cron.ScheduledTask | null = null;

  private isRunning = false;
  private errors = {
    evChargers: null as string | null,
    trafficSpeedBands: null as string | null,
    trafficIncidents: null as string | null,
  };

  /**
   * Start all polling tasks
   */
  async start(): Promise<void> {
    if (this.isRunning) {
      console.warn('[Polling] Polling service is already running');
      return;
    }

    console.log('[Polling] Starting data polling service...');

    // Initial fetch for all data
    await this.initialFetch();

    // Schedule EV Chargers polling - every 5 minutes
    this.evChargerTask = cron.schedule('*/5 * * * *', async () => {
      await this.pollEVChargers();
    });

    // Schedule Traffic Speed Bands polling - every 5 minutes
    this.speedBandsTask = cron.schedule('*/5 * * * *', async () => {
      await this.pollSpeedBands();
    });

    // Schedule Traffic Incidents polling - every 2 minutes
    this.incidentsTask = cron.schedule('*/2 * * * *', async () => {
      await this.pollIncidents();
    });

    this.isRunning = true;
    console.log('[Polling] Data polling service started successfully');
    console.log('[Polling] Schedule:');
    console.log('  - EV Chargers: Every 5 minutes');
    console.log('  - Traffic Speed Bands: Every 5 minutes');
    console.log('  - Traffic Incidents: Every 2 minutes');
  }

  /**
   * Stop all polling tasks
   */
  stop(): void {
    if (!this.isRunning) {
      console.warn('[Polling] Polling service is not running');
      return;
    }

    console.log('[Polling] Stopping data polling service...');

    this.evChargerTask?.stop();
    this.speedBandsTask?.stop();
    this.incidentsTask?.stop();

    this.evChargerTask = null;
    this.speedBandsTask = null;
    this.incidentsTask = null;

    this.isRunning = false;
    console.log('[Polling] Data polling service stopped');
  }

  /**
   * Get current polling status
   */
  getStatus(): PollingStatus {
    const evService = getEVChargingService();
    const speedService = getTrafficSpeedService();
    const incidentsService = getTrafficIncidentsService();

    return {
      isRunning: this.isRunning,
      lastPollTimes: {
        evChargers: evService.getLastFetchTime(),
        trafficSpeedBands: speedService.getLastFetchTime(),
        trafficIncidents: incidentsService.getLastFetchTime(),
      },
      errors: { ...this.errors },
    };
  }

  /**
   * Perform initial fetch of all data
   */
  private async initialFetch(): Promise<void> {
    console.log('[Polling] Performing initial data fetch...');

    const results = await Promise.allSettled([
      this.pollEVChargers(),
      this.pollSpeedBands(),
      this.pollIncidents(),
    ]);

    const failures = results.filter((r) => r.status === 'rejected');
    if (failures.length > 0) {
      console.warn(`[Polling] Initial fetch had ${failures.length} failures, but continuing with available data`);
    } else {
      console.log('[Polling] Initial data fetch completed successfully');
    }
  }

  /**
   * Poll EV Chargers data
   */
  private async pollEVChargers(): Promise<void> {
    const service = getEVChargingService();
    const startTime = Date.now();

    try {
      const chargers = await service.fetchAllChargers();
      const duration = Date.now() - startTime;
      console.log(`[Polling] EV Chargers refreshed: ${chargers.length} locations (${duration}ms)`);
      this.errors.evChargers = null;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error('[Polling] EV Chargers poll failed:', errorMessage);
      this.errors.evChargers = errorMessage;
    }
  }

  /**
   * Poll Traffic Speed Bands data
   */
  private async pollSpeedBands(): Promise<void> {
    const service = getTrafficSpeedService();
    const startTime = Date.now();

    try {
      const bands = await service.fetchAllSpeedBands();
      const duration = Date.now() - startTime;
      console.log(`[Polling] Speed Bands refreshed: ${bands.length} records (${duration}ms)`);
      this.errors.trafficSpeedBands = null;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error('[Polling] Speed Bands poll failed:', errorMessage);
      this.errors.trafficSpeedBands = errorMessage;
    }
  }

  /**
   * Poll Traffic Incidents data
   */
  private async pollIncidents(): Promise<void> {
    const service = getTrafficIncidentsService();
    const startTime = Date.now();

    try {
      const incidents = await service.fetchAllIncidents();
      const duration = Date.now() - startTime;
      console.log(`[Polling] Incidents refreshed: ${incidents.length} records (${duration}ms)`);
      this.errors.trafficIncidents = null;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error('[Polling] Incidents poll failed:', errorMessage);
      this.errors.trafficIncidents = errorMessage;
    }
  }

  /**
   * Force refresh all data immediately
   */
  async forceRefresh(): Promise<void> {
    console.log('[Polling] Force refreshing all data...');

    await Promise.allSettled([
      this.pollEVChargers(),
      this.pollSpeedBands(),
      this.pollIncidents(),
    ]);

    console.log('[Polling] Force refresh completed');
  }
}

// Singleton instance
let serviceInstance: PollingService | null = null;

export function getPollingService(): PollingService {
  if (!serviceInstance) {
    serviceInstance = new PollingService();
  }
  return serviceInstance;
}
