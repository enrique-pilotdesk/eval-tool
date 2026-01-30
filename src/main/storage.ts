import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import type { EntityType, Settings } from '../shared/types';

export class StorageService {
  private defaultPath: string;  // App's data folder - no permissions needed
  private dataPath: string;      // Current data path (may be customized)

  constructor() {
    // Use app's userData folder (~/Library/Application Support/EvalTool on macOS)
    // This doesn't require special permissions unlike ~/Documents
    this.defaultPath = app.getPath('userData');
    this.dataPath = this.defaultPath;
    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    const directories = ['agents', 'testSuites', 'evaluations', 'judges', 'mcpServers', 'chatSessions', 'workflows', 'workflowExecutions'];

    // Ensure base data directory exists
    if (!fs.existsSync(this.dataPath)) {
      fs.mkdirSync(this.dataPath, { recursive: true });
    }

    // Ensure entity subdirectories exist
    for (const dir of directories) {
      const dirPath = path.join(this.dataPath, dir);
      if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
      }
    }
  }

  getDataPath(): string {
    return this.dataPath;
  }

  setDataPath(newPath: string): void {
    this.dataPath = newPath;
    this.ensureDirectories();
  }

  private getEntityPath(entityType: EntityType, id: string): string {
    return path.join(this.dataPath, entityType, `${id}.json`);
  }

  private getEntityDir(entityType: EntityType): string {
    return path.join(this.dataPath, entityType);
  }

  async read<T>(entityType: EntityType, id: string): Promise<T | null> {
    const filePath = this.getEntityPath(entityType, id);

    try {
      if (!fs.existsSync(filePath)) {
        return null;
      }
      const content = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(content) as T;
    } catch (error) {
      console.error(`Error reading ${entityType}/${id}:`, error);
      return null;
    }
  }

  async write<T extends { id: string }>(entityType: EntityType, data: T): Promise<void> {
    const filePath = this.getEntityPath(entityType, data.id);

    try {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    } catch (error) {
      console.error(`Error writing ${entityType}/${data.id}:`, error);
      throw error;
    }
  }

  async delete(entityType: EntityType, id: string): Promise<void> {
    const filePath = this.getEntityPath(entityType, id);

    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch (error) {
      console.error(`Error deleting ${entityType}/${id}:`, error);
      throw error;
    }
  }

  async list<T>(entityType: EntityType): Promise<T[]> {
    const dirPath = this.getEntityDir(entityType);

    try {
      if (!fs.existsSync(dirPath)) {
        return [];
      }

      const files = fs.readdirSync(dirPath).filter((f) => f.endsWith('.json'));
      const items: T[] = [];

      for (const file of files) {
        const filePath = path.join(dirPath, file);
        try {
          const content = fs.readFileSync(filePath, 'utf-8');
          items.push(JSON.parse(content) as T);
        } catch (error) {
          console.error(`Error reading file ${file}:`, error);
        }
      }

      return items;
    } catch (error) {
      console.error(`Error listing ${entityType}:`, error);
      return [];
    }
  }

  // Settings stored in current data path
  private getSettingsPath(): string {
    return path.join(this.dataPath, 'settings.json');
  }

  async getSettings(): Promise<Settings> {
    const defaultSettings: Settings = {
      dataPath: this.dataPath,
      apiKeys: {},
      defaults: {
        provider: 'anthropic',
        model: 'claude-sonnet-4-20250514',
        temperature: 0.7,
        maxTokens: 4096,
      },
      ui: {
        theme: 'system',
        compactMode: false,
      },
    };

    try {
      // Try current data path first
      let filePath = this.getSettingsPath();
      let content: string | null = null;

      if (fs.existsSync(filePath)) {
        content = fs.readFileSync(filePath, 'utf-8');
      } else if (this.dataPath !== this.defaultPath) {
        // If not at default path and no settings found, try default path as fallback
        const fallbackPath = path.join(this.defaultPath, 'settings.json');
        if (fs.existsSync(fallbackPath)) {
          content = fs.readFileSync(fallbackPath, 'utf-8');
        }
      }

      if (!content) {
        return defaultSettings;
      }

      const loadedSettings = { ...defaultSettings, ...JSON.parse(content) };

      // If settings specify a different data path, switch to it and re-read from there
      if (loadedSettings.dataPath && loadedSettings.dataPath !== this.dataPath) {
        this.setDataPath(loadedSettings.dataPath);

        // Re-read settings from the new data path to get the full settings (including API keys)
        const newSettingsPath = this.getSettingsPath();
        if (fs.existsSync(newSettingsPath)) {
          const newContent = fs.readFileSync(newSettingsPath, 'utf-8');
          const newSettings = { ...defaultSettings, ...JSON.parse(newContent) };
          return newSettings;
        }
      }

      return loadedSettings;
    } catch (error) {
      console.error('Error reading settings:', error);
      return defaultSettings;
    }
  }

  async setSettings(settings: Partial<Settings>): Promise<void> {
    const filePath = this.getSettingsPath();

    try {
      const current = await this.getSettings();
      const updated = { ...current, ...settings };
      fs.writeFileSync(filePath, JSON.stringify(updated, null, 2), 'utf-8');

      // Update data path if changed
      if (settings.dataPath && settings.dataPath !== this.dataPath) {
        this.setDataPath(settings.dataPath);
      }
    } catch (error) {
      console.error('Error writing settings:', error);
      throw error;
    }
  }
}

export const storage = new StorageService();
