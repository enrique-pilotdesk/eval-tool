/**
 * Settings Manager
 *
 * Centralized settings management with automatic API key synchronization.
 * Abstracts storage access and ensures AI providers stay in sync.
 */

import { storage } from './storage';
import { setApiKeys } from './ai/provider';
import type { Settings } from '../shared/types';

class AppSettings {
  private cachedSettings: Settings | null = null;

  /**
   * Loads settings from storage and syncs API keys.
   * Call this once at app startup.
   */
  async load(): Promise<Settings> {
    this.cachedSettings = await storage.getSettings();
    this.syncApiKeys();
    return this.cachedSettings;
  }

  /**
   * Returns cached settings. Throws if settings haven't been loaded.
   */
  get(): Settings {
    if (!this.cachedSettings) {
      throw new Error('Settings not loaded. Call load() first.');
    }
    return this.cachedSettings;
  }

  /**
   * Returns cached settings or loads them if not cached.
   */
  async getOrLoad(): Promise<Settings> {
    if (!this.cachedSettings) {
      return this.load();
    }
    return this.cachedSettings;
  }

  /**
   * Updates settings and syncs API keys if they changed.
   */
  async update(partial: Partial<Settings>): Promise<Settings> {
    await storage.setSettings(partial);
    // Reload to get the merged settings
    this.cachedSettings = await storage.getSettings();

    // Sync API keys if they were updated
    if (partial.apiKeys) {
      this.syncApiKeys();
    }

    return this.cachedSettings;
  }

  /**
   * Syncs API keys from current settings to AI providers.
   */
  private syncApiKeys(): void {
    if (this.cachedSettings?.apiKeys) {
      setApiKeys({
        anthropic: this.cachedSettings.apiKeys.anthropic,
        openai: this.cachedSettings.apiKeys.openai,
        google: this.cachedSettings.apiKeys.google,
      });
    }
  }

  /**
   * Gets API key for a specific provider.
   */
  getApiKey(provider: 'anthropic' | 'openai' | 'google'): string | undefined {
    return this.cachedSettings?.apiKeys?.[provider];
  }

  /**
   * Checks if an API key is configured for a provider.
   */
  hasApiKey(provider: 'anthropic' | 'openai' | 'google'): boolean {
    const key = this.getApiKey(provider);
    return !!key && key.length > 0;
  }
}

export const settings = new AppSettings();
