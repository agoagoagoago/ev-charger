/**
 * HTTP Server for EV Charger Data Engine
 * Serves API endpoints and static files
 */

import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { getLTAClient } from './api/lta-client';
import { getPollingService } from './services/polling.service';
import { getRecommendationService } from './services/recommendation.service';
import { GeoLocation } from './types/lta-api.types';

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Serve static files from project root
app.use(express.static(path.join(__dirname, '..')));

// Default user location (Orchard Road)
const DEFAULT_LOCATION: GeoLocation = {
  latitude: 1.3048,
  longitude: 103.8318,
};

// API Routes

/**
 * GET /api/recommendations
 * Get charger recommendations based on user location
 * Query params:
 *   - lat: latitude (default: 1.3048)
 *   - lng: longitude (default: 103.8318)
 *   - maxResults: max recommendations (default: 20)
 *   - maxDistance: max distance in km (default: 15)
 */
app.get('/api/recommendations', async (req, res) => {
  try {
    const lat = parseFloat(req.query.lat as string) || DEFAULT_LOCATION.latitude;
    const lng = parseFloat(req.query.lng as string) || DEFAULT_LOCATION.longitude;
    const maxResults = parseInt(req.query.maxResults as string) || 20;
    const maxDistance = parseFloat(req.query.maxDistance as string) || 15;

    const recommendationService = getRecommendationService();
    const data = await recommendationService.getRecommendations(
      { latitude: lat, longitude: lng },
      {
        maxResults,
        maxDistanceKm: maxDistance,
        includeOccupied: true,
      }
    );

    res.json(data);
  } catch (error) {
    console.error('[API] Error fetching recommendations:', error);
    res.status(500).json({
      error: 'Failed to fetch recommendations',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * GET /api/status
 * Get polling service status
 */
app.get('/api/status', (req, res) => {
  const pollingService = getPollingService();
  res.json(pollingService.getStatus());
});

/**
 * POST /api/refresh
 * Force refresh all data
 */
app.post('/api/refresh', async (req, res) => {
  try {
    const pollingService = getPollingService();
    await pollingService.forceRefresh();
    res.json({ success: true, message: 'Data refreshed successfully' });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * Serve the viewer HTML at root
 */
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'viewer.html'));
});

// Initialize and start server
async function startServer() {
  console.log('='.repeat(60));
  console.log('EV Charger Data Engine - HTTP Server');
  console.log('='.repeat(60));
  console.log('');

  // Validate API key
  try {
    getLTAClient();
    console.log('[Init] LTA DataMall API client initialized');
  } catch (error) {
    console.error('[Init] Failed to initialize API client:', error);
    console.error('Please set the LTA_ACCOUNT_KEY environment variable');
    process.exit(1);
  }

  // Start polling service
  const pollingService = getPollingService();
  await pollingService.start();

  // Start HTTP server
  app.listen(PORT, () => {
    console.log('');
    console.log(`[Server] HTTP server running at http://localhost:${PORT}`);
    console.log(`[Server] API endpoint: http://localhost:${PORT}/api/recommendations`);
    console.log(`[Server] Viewer: http://localhost:${PORT}/`);
    console.log('');
  });
}

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  getPollingService().stop();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\nShutting down...');
  getPollingService().stop();
  process.exit(0);
});

startServer().catch(console.error);
