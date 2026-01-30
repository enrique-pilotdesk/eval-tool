import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import https from 'node:https';
import path from 'node:path';
import started from 'electron-squirrel-startup';

// Vite globals injected at build time
declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;
import { storage } from './main/storage';
import { evaluationRunner } from './main/evaluations/runner';
import { playgroundRunner } from './main/playground/runner';
import { mcpClientManager } from './main/mcpClient';
import { workflowDecomposer } from './main/workflows/decomposer';
import { workflowRunner } from './main/workflows/runner';
import { settings } from './main/settings';
import type { EntityType, Settings, McpServer, Workflow, Agent } from './shared/types';

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;

const createWindow = () => {
  // Create the browser window.
  mainWindow = new BrowserWindow({
    title: 'EvalTool',
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 12 },
  });

  // Load the index.html of the app.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)
    );
  }
};

// Register IPC handlers
function registerIpcHandlers() {
  // Storage handlers
  ipcMain.handle(
    'storage:read',
    async (_event, entityType: EntityType, id: string) => {
      return storage.read(entityType, id);
    }
  );

  ipcMain.handle(
    'storage:write',
    async (_event, entityType: EntityType, data: { id: string }) => {
      return storage.write(entityType, data);
    }
  );

  ipcMain.handle(
    'storage:delete',
    async (_event, entityType: EntityType, id: string) => {
      return storage.delete(entityType, id);
    }
  );

  ipcMain.handle('storage:list', async (_event, entityType: EntityType) => {
    return storage.list(entityType);
  });

  // Settings handlers
  ipcMain.handle('settings:get', async () => {
    return settings.getOrLoad();
  });

  ipcMain.handle('settings:set', async (_event, newSettings: Partial<Settings>) => {
    return settings.update(newSettings);
  });

  // Evaluation handlers
  ipcMain.handle(
    'evaluation:run',
    async (_event, evaluationId: string, options?: { retryFailedOnly?: boolean }) => {
      evaluationRunner.run(
        evaluationId,
        (progress) => {
          // Send progress to renderer
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('evaluation:progress', progress);
          }
        },
        options
      );
    }
  );

  ipcMain.handle('evaluation:stop', async (_event, evaluationId: string) => {
    evaluationRunner.stop(evaluationId);
  });

  // Dialog handlers
  ipcMain.handle('dialog:selectFolder', async () => {
    if (!mainWindow) {
      return null;
    }
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Select Data Storage Folder',
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  // API testing handlers
  ipcMain.handle('api:testAnthropicKey', async (_event, apiKey: string) => {
    return new Promise((resolve) => {
      const postData = JSON.stringify({
        model: 'claude-3-haiku-20240307',
        max_tokens: 10,
        messages: [{ role: 'user', content: 'Hi' }],
      });

      const req = https.request(
        {
          hostname: 'api.anthropic.com',
          port: 443,
          path: '/v1/messages',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData),
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => {
            if (res.statusCode === 200) {
              resolve({ success: true });
            } else if (res.statusCode === 401) {
              resolve({ success: false, error: 'Invalid API key' });
            } else {
              // Try to parse error message from response
              try {
                const parsed = JSON.parse(data);
                const errorMsg = parsed.error?.message || `HTTP ${res.statusCode}`;
                resolve({ success: false, error: errorMsg });
              } catch {
                resolve({ success: false, error: `HTTP ${res.statusCode}` });
              }
            }
          });
        }
      );

      req.on('error', (e) => {
        resolve({ success: false, error: e.message });
      });

      req.write(postData);
      req.end();
    });
  });

  ipcMain.handle('api:testOpenAIKey', async (_event, apiKey: string) => {
    return new Promise((resolve) => {
      const req = https.request(
        {
          hostname: 'api.openai.com',
          port: 443,
          path: '/v1/models',
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => {
            if (res.statusCode === 200) {
              resolve({ success: true });
            } else if (res.statusCode === 401) {
              resolve({ success: false, error: 'Invalid API key' });
            } else {
              try {
                const parsed = JSON.parse(data);
                const errorMsg = parsed.error?.message || `HTTP ${res.statusCode}`;
                resolve({ success: false, error: errorMsg });
              } catch {
                resolve({ success: false, error: `HTTP ${res.statusCode}` });
              }
            }
          });
        }
      );

      req.on('error', (e) => {
        resolve({ success: false, error: e.message });
      });

      req.end();
    });
  });

  // MCP handlers
  ipcMain.handle('mcp:testConnection', async (_event, server: McpServer) => {
    return mcpClientManager.testConnection(server);
  });

  ipcMain.handle('mcp:listTools', async (_event, serverId: string) => {
    const server = await storage.read<McpServer>('mcpServers', serverId);
    if (!server) {
      return { success: false, error: 'Server not found' };
    }
    try {
      await mcpClientManager.connect(server);
      const tools = await mcpClientManager.listTools(serverId);
      await mcpClientManager.disconnect(serverId);
      return { success: true, tools };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to list tools',
      };
    }
  });

  // Playground handler
  ipcMain.handle(
    'playground:run',
    async (
      _event,
      agentId: string,
      input: string,
      history: Array<{ role: string; content: string }>
    ) => {
      // Set up streaming callback
      playgroundRunner.setStreamCallback((data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('playground:stream', data);
        }
      });

      try {
        return await playgroundRunner.run(agentId, input, history);
      } finally {
        playgroundRunner.setStreamCallback(null);
      }
    }
  );

  // Workflow handlers
  ipcMain.handle('workflow:decompose', async (_event, workflowId: string) => {
    const workflow = await storage.read<Workflow>('workflows', workflowId);
    if (!workflow) {
      throw new Error('Workflow not found');
    }

    const agent = await storage.read<Agent>('agents', workflow.decompositionAgentId);
    if (!agent) {
      throw new Error('Agent not found');
    }

    // Update status to pending
    workflow.decompositionStatus = 'pending';
    await storage.write('workflows', workflow);

    try {
      const result = await workflowDecomposer.decompose(
        workflow.originalTask,
        agent
      );

      if (result.error) {
        workflow.decompositionStatus = 'failed';
        workflow.decompositionError = result.error;
      } else {
        workflow.steps = result.steps;
        workflow.decompositionStatus = 'completed';
        workflow.decompositionError = undefined;
      }
      workflow.updatedAt = new Date().toISOString();
      await storage.write('workflows', workflow);

      return { success: !result.error, error: result.error, steps: result.steps };
    } catch (error) {
      workflow.decompositionStatus = 'failed';
      workflow.decompositionError = error instanceof Error ? error.message : 'Unknown error';
      workflow.updatedAt = new Date().toISOString();
      await storage.write('workflows', workflow);
      throw error;
    }
  });

  ipcMain.handle(
    'workflow:run',
    async (_event, executionId: string, options?: { startFromStep?: number }) => {
      workflowRunner.run(
        executionId,
        (progress) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('workflow:progress', progress);
          }
        },
        options
      );
    }
  );

  ipcMain.handle('workflow:stop', async (_event, executionId: string) => {
    workflowRunner.stop(executionId);
  });

  ipcMain.handle('workflow:resume', async (_event, executionId: string, userInput: string) => {
    workflowRunner.resumeWithInput(
      executionId,
      userInput,
      (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('workflow:progress', progress);
        }
      }
    );
  });

  ipcMain.handle('workflow:skip', async (_event, executionId: string) => {
    workflowRunner.skipPausedStep(
      executionId,
      (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('workflow:progress', progress);
        }
      }
    );
  });
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
app.on('ready', async () => {
  // Set dock icon on macOS (dev mode only - packaged app uses icon from forge config)
  if (process.platform === 'darwin' && app.dock && MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    const iconPath = path.join(__dirname, '../../assets/icons/icon.png');
    app.dock.setIcon(iconPath);
  }

  // Load settings and sync API keys
  try {
    await settings.load();
  } catch (error) {
    console.error('Failed to load settings:', error);
  }

  registerIpcHandlers();
  createWindow();
});

// Quit when all windows are closed, except on macOS.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  // On macOS, re-create a window when the dock icon is clicked.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
