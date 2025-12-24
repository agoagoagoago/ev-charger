/**
 * LTA DataMall API Client
 * Handles authentication, pagination, retries, and error handling
 */

import axios, { AxiosInstance, AxiosError } from 'axios';
import { LTAApiConfig, LTAApiResponse } from '../types/lta-api.types';

const DEFAULT_CONFIG: LTAApiConfig = {
  accountKey: process.env.LTA_ACCOUNT_KEY || '',
  baseUrl: 'https://datamall2.mytransport.sg/ltaodataservice',
  timeout: 30000,
  retryAttempts: 3,
  retryDelay: 1000,
};

export class LTADataMallClient {
  private client: AxiosInstance;
  private config: LTAApiConfig;

  constructor(config: Partial<LTAApiConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };

    if (!this.config.accountKey) {
      throw new Error('LTA_ACCOUNT_KEY is required. Set it via environment variable or config.');
    }

    this.client = axios.create({
      baseURL: this.config.baseUrl,
      timeout: this.config.timeout,
      headers: {
        AccountKey: this.config.accountKey,
        accept: 'application/json',
      },
    });
  }

  /**
   * Generic API request with retry logic
   */
  private async request<T>(
    endpoint: string,
    params: Record<string, string | number> = {}
  ): Promise<T[]> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= this.config.retryAttempts; attempt++) {
      try {
        const response = await this.client.get(endpoint, { params });

        // Handle different response structures
        const data = response.data;

        // Standard LTA response: { value: [...] }
        if (data && Array.isArray(data.value)) {
          return data.value;
        }

        // EV Charging Points API: { value: { evLocationsData: [...] } }
        if (data?.value?.evLocationsData && Array.isArray(data.value.evLocationsData)) {
          return data.value.evLocationsData as T[];
        }

        // Some endpoints might return data directly as array
        if (Array.isArray(data)) {
          return data;
        }

        // If no value array, return empty array
        return [];
      } catch (error) {
        lastError = error as Error;
        const axiosError = error as AxiosError;

        // Log the error
        console.error(
          `[LTA API] Attempt ${attempt}/${this.config.retryAttempts} failed for ${endpoint}:`,
          axiosError.message
        );

        // Don't retry on 4xx errors (client errors)
        if (axiosError.response && axiosError.response.status >= 400 && axiosError.response.status < 500) {
          throw new Error(
            `LTA API client error (${axiosError.response.status}): ${axiosError.message}`
          );
        }

        // Wait before retrying (exponential backoff)
        if (attempt < this.config.retryAttempts) {
          const delay = this.config.retryDelay * Math.pow(2, attempt - 1);
          await this.sleep(delay);
        }
      }
    }

    throw new Error(`LTA API request failed after ${this.config.retryAttempts} attempts: ${lastError?.message}`);
  }

  /**
   * Fetch all records with pagination support
   * LTA API returns max 500 records per request
   */
  async fetchAllPaginated<T>(
    endpoint: string,
    params: Record<string, string | number> = {}
  ): Promise<T[]> {
    const allRecords: T[] = [];
    let skip = 0;
    const pageSize = 500;

    while (true) {
      const paginatedParams = { ...params, $skip: skip };
      const records = await this.request<T>(endpoint, paginatedParams);

      if (records.length === 0) {
        break;
      }

      allRecords.push(...records);

      // If we got less than 500 records, we've reached the end
      if (records.length < pageSize) {
        break;
      }

      skip += pageSize;
    }

    return allRecords;
  }

  /**
   * Fetch single page of records
   */
  async fetch<T>(
    endpoint: string,
    params: Record<string, string | number> = {}
  ): Promise<T[]> {
    return this.request<T>(endpoint, params);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

// Singleton instance for shared use
let clientInstance: LTADataMallClient | null = null;

export function getLTAClient(config?: Partial<LTAApiConfig>): LTADataMallClient {
  if (!clientInstance) {
    clientInstance = new LTADataMallClient(config);
  }
  return clientInstance;
}

export function resetLTAClient(): void {
  clientInstance = null;
}
