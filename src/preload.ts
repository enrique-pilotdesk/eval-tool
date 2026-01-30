import { contextBridge, ipcRenderer } from 'electron';
import type { EntityType, Settings, McpServer, McpToolDefinition, ToolCall, TokenUsage, WorkflowStep, WorkflowProgress } from './shared/types';

// Expose protected methods that allow the renderer process to use
// ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  // Storage operations
  storage: {
    read: <T>(entityType: EntityType, id: string): Promise<T | null> =>
      ipcRenderer.invoke('storage:read', entityType, id),

    write: <T extends { id: string }>(entityType: EntityType, data: T): Promise<void> =>
      ipcRenderer.invoke('storage:write', entityType, data),

    delete: (entityType: EntityType, id: string): Promise<void> =>
      ipcRenderer.invoke('storage:delete', entityType, id),

    list: <T>(entityType: EntityType): Promise<T[]> =>
      ipcRenderer.invoke('storage:list', entityType),
  },

  // Settings operations
  settings: {
    get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
    set: (settings: Partial<Settings>): Promise<void> =>
      ipcRenderer.invoke('settings:set', settings),
  },

  // Evaluation operations
  evaluation: {
    run: (evaluationId: string, options?: { retryFailedOnly?: boolean }): Promise<void> =>
      ipcRenderer.invoke('evaluation:run', evaluationId, options),
    stop: (evaluationId: string): Promise<void> =>
      ipcRenderer.invoke('evaluation:stop', evaluationId),
    onProgress: (callback: (progress: unknown) => void) => {
      const subscription = (_event: Electron.IpcRendererEvent, progress: unknown) =>
        callback(progress);
      ipcRenderer.on('evaluation:progress', subscription);
      return () => {
        ipcRenderer.removeListener('evaluation:progress', subscription);
      };
    },
  },

  // Dialog operations
  dialog: {
    selectFolder: (): Promise<string | null> =>
      ipcRenderer.invoke('dialog:selectFolder'),
  },

  // API testing
  api: {
    testAnthropicKey: (apiKey: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('api:testAnthropicKey', apiKey),
    testOpenAIKey: (apiKey: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('api:testOpenAIKey', apiKey),
  },

  // MCP operations
  mcp: {
    testConnection: (
      server: McpServer
    ): Promise<{ success: boolean; tools?: McpToolDefinition[]; error?: string }> =>
      ipcRenderer.invoke('mcp:testConnection', server),
    listTools: (
      serverId: string
    ): Promise<{ success: boolean; tools?: McpToolDefinition[]; error?: string }> =>
      ipcRenderer.invoke('mcp:listTools', serverId),
  },

  // Playground operations
  playground: {
    run: (
      agentId: string,
      input: string,
      history: Array<{ role: string; content: string }>
    ): Promise<{ output: string; toolCalls?: ToolCall[]; model?: string; tokenUsage?: TokenUsage }> =>
      ipcRenderer.invoke('playground:run', agentId, input, history),
    onStream: (callback: (data: { type: string; content?: string; toolCall?: ToolCall; done?: boolean }) => void) => {
      const subscription = (_event: Electron.IpcRendererEvent, data: { type: string; content?: string; toolCall?: ToolCall; done?: boolean }) =>
        callback(data);
      ipcRenderer.on('playground:stream', subscription);
      return () => {
        ipcRenderer.removeListener('playground:stream', subscription);
      };
    },
  },

  // Workflow operations
  workflow: {
    decompose: (workflowId: string): Promise<{ success: boolean; error?: string; steps?: WorkflowStep[] }> =>
      ipcRenderer.invoke('workflow:decompose', workflowId),
    run: (executionId: string, options?: { startFromStep?: number }): Promise<void> =>
      ipcRenderer.invoke('workflow:run', executionId, options),
    stop: (executionId: string): Promise<void> =>
      ipcRenderer.invoke('workflow:stop', executionId),
    resume: (executionId: string, userInput: string): Promise<void> =>
      ipcRenderer.invoke('workflow:resume', executionId, userInput),
    skip: (executionId: string): Promise<void> =>
      ipcRenderer.invoke('workflow:skip', executionId),
    onProgress: (callback: (progress: WorkflowProgress) => void) => {
      const subscription = (_event: Electron.IpcRendererEvent, progress: WorkflowProgress) =>
        callback(progress);
      ipcRenderer.on('workflow:progress', subscription);
      return () => {
        ipcRenderer.removeListener('workflow:progress', subscription);
      };
    },
  },
});

// Type declarations for the exposed API
export type ElectronAPI = {
  storage: {
    read: <T>(entityType: EntityType, id: string) => Promise<T | null>;
    write: <T extends { id: string }>(entityType: EntityType, data: T) => Promise<void>;
    delete: (entityType: EntityType, id: string) => Promise<void>;
    list: <T>(entityType: EntityType) => Promise<T[]>;
  };
  settings: {
    get: () => Promise<Settings>;
    set: (settings: Partial<Settings>) => Promise<void>;
  };
  evaluation: {
    run: (evaluationId: string, options?: { retryFailedOnly?: boolean }) => Promise<void>;
    stop: (evaluationId: string) => Promise<void>;
    onProgress: (callback: (progress: unknown) => void) => () => void;
  };
  dialog: {
    selectFolder: () => Promise<string | null>;
  };
  api: {
    testAnthropicKey: (apiKey: string) => Promise<{ success: boolean; error?: string }>;
    testOpenAIKey: (apiKey: string) => Promise<{ success: boolean; error?: string }>;
  };
  mcp: {
    testConnection: (
      server: McpServer
    ) => Promise<{ success: boolean; tools?: McpToolDefinition[]; error?: string }>;
    listTools: (
      serverId: string
    ) => Promise<{ success: boolean; tools?: McpToolDefinition[]; error?: string }>;
  };
  playground: {
    run: (
      agentId: string,
      input: string,
      history: Array<{ role: string; content: string }>
    ) => Promise<{ output: string; toolCalls?: ToolCall[]; model?: string; tokenUsage?: TokenUsage }>;
    onStream: (callback: (data: { type: string; content?: string; toolCall?: ToolCall; done?: boolean }) => void) => () => void;
  };
  workflow: {
    decompose: (workflowId: string) => Promise<{ success: boolean; error?: string; steps?: WorkflowStep[] }>;
    run: (executionId: string, options?: { startFromStep?: number }) => Promise<void>;
    stop: (executionId: string) => Promise<void>;
    resume: (executionId: string, userInput: string) => Promise<void>;
    skip: (executionId: string) => Promise<void>;
    onProgress: (callback: (progress: WorkflowProgress) => void) => () => void;
  };
};

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
