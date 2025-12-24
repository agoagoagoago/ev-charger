/**
 * LTA DataMall API Type Definitions
 * Based on LTA DataMall API User Guide v6.5
 */

// ============================================================================
// Common Types
// ============================================================================

export interface LTAApiResponse<T> {
  'odata.metadata': string;
  value: T[];
}

// ============================================================================
// EV Charging Points API Types (Section 2.28)
// ============================================================================

/**
 * EV Charger Status Codes
 * 0 = Occupied
 * 1 = Available
 * 100 = Not Available
 */
export enum EVChargerStatus {
  OCCUPIED = 0,
  AVAILABLE = 1,
  NOT_AVAILABLE = 100,
}

export type EVChargerStatusString = 'Available' | 'Occupied' | 'Not Available' | 'Unknown';

export interface PlugType {
  plugType: string;
  powerRating: string;
  chargingSpeed: string;
}

export interface EVId {
  evId: string;
  status: EVChargerStatus | '';
}

export interface ChargingPoint {
  chargingPointId: string;
  plugTypes: PlugType[];
  evIds: EVId[];
}

export interface EVChargingPointRaw {
  address: string;
  name: string;
  longitude: string;
  latitude: string;
  locationId: string;
  chargingPoints: ChargingPoint[];
}

export interface EVChargingPointParsed {
  locationId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  operator: string;
  chargingPoints: ParsedChargingPoint[];
}

export interface ParsedChargingPoint {
  chargingPointId: string;
  plugType: string;
  powerRating: string;
  chargingSpeed: string;
  powerType: 'AC' | 'DC' | 'Unknown';
  chargingSpeedKW: number;
  status: EVChargerStatusString;
  availableCount: number;
  occupiedCount: number;
  totalCount: number;
}

// ============================================================================
// Traffic Speed Bands API v4 Types (Section 2.19)
// ============================================================================

/**
 * Speed Band Categories (10 km/h intervals)
 * Band 1: 0-10 km/h (severe congestion)
 * Band 2: 10-20 km/h
 * Band 3: 20-30 km/h
 * Band 4: 30-40 km/h
 * Band 5: 40-50 km/h
 * Band 6: 50-60 km/h
 * Band 7: 60-70 km/h
 * Band 8: 70+ km/h (free flow)
 */
export interface TrafficSpeedBandRaw {
  LinkID: string;
  RoadName: string;
  RoadCategory: string;
  SpeedBand: number;
  MinimumSpeed: string;
  MaximumSpeed: string;
  StartLon: string;
  StartLat: string;
  EndLon: string;
  EndLat: string;
}

export interface TrafficSpeedBandParsed {
  linkId: string;
  roadName: string;
  roadCategory: string;
  speedBand: number;
  minimumSpeed: number;
  maximumSpeed: number;
  averageSpeed: number;
  startLon: number;
  startLat: number;
  endLon: number;
  endLat: number;
}

// ============================================================================
// Traffic Incidents API Types (Section 2.18)
// ============================================================================

export type IncidentType =
  | 'Accident'
  | 'Road Work'
  | 'Vehicle breakdown'
  | 'Weather'
  | 'Obstacle'
  | 'Road Block'
  | 'Heavy Traffic'
  | 'Misc.'
  | 'Diversion'
  | 'Unattended Vehicle';

export interface TrafficIncidentRaw {
  Type: string;
  Latitude: string;
  Longitude: string;
  Message: string;
}

export interface TrafficIncidentParsed {
  type: IncidentType | string;
  latitude: number;
  longitude: number;
  message: string;
  affectedRadius: number; // Estimated radius of impact in km
}

// ============================================================================
// Unified Output Types
// ============================================================================

export interface ChargerRecommendation {
  locationId: string;
  name: string;
  address: string;
  operator: string;
  latitude: number;
  longitude: number;
  plugType: string;
  powerType: 'AC' | 'DC' | 'Unknown';
  chargingSpeedKW: number;
  status: EVChargerStatusString;
  availableSlots: number;
  totalSlots: number;
  distanceKm: number;
  trafficAdjustedETAMinutes: number;
  timeToChargeScore: number;
  nearbyIncidents: TrafficIncidentParsed[];
  congestionLevel: 'Free Flow' | 'Light' | 'Moderate' | 'Heavy' | 'Severe';
}

export interface UnifiedDataFeed {
  timestamp: string;
  userLocation: {
    latitude: number;
    longitude: number;
  };
  recommendations: ChargerRecommendation[];
  metadata: {
    totalChargersFound: number;
    availableChargersCount: number;
    trafficDataPoints: number;
    activeIncidents: number;
    lastUpdated: {
      evChargers: string;
      trafficSpeedBands: string;
      trafficIncidents: string;
    };
  };
}

// ============================================================================
// Configuration Types
// ============================================================================

export interface LTAApiConfig {
  accountKey: string;
  baseUrl: string;
  timeout: number;
  retryAttempts: number;
  retryDelay: number;
}

export interface PollingConfig {
  evChargersIntervalMs: number;
  trafficSpeedBandsIntervalMs: number;
  trafficIncidentsIntervalMs: number;
}

export interface GeoLocation {
  latitude: number;
  longitude: number;
}
