import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServer, McpToolDefinition } from '../shared/types';

const TOOL_CALL_TIMEOUT = 30000; // 30 seconds
const MAX_RETRIES = 1; // Reduced since we create fresh connections

interface McpConnection {
  client: Client;
  server: McpServer;
}

export class McpClientManager {
  // Cache server configs for reconnection, but connections are per-call
  private serverConfigs: Map<string, McpServer> = new Map();
  private toolsCache: Map<string, McpToolDefinition[]> = new Map();

  async connect(server: McpServer): Promise<McpToolDefinition[]> {
    // Store server config for later use
    this.serverConfigs.set(server.id, server);

    // Check cache first
    const cached = this.toolsCache.get(server.id);
    if (cached) {
      return cached;
    }

    // Create a temporary connection just to list tools
    const { client } = await this.createConnection(server);

    try {
      const result = await client.listTools();
      const tools = result.tools.map((tool) => ({
        name: tool.name,
        description: tool.description || '',
        inputSchema: tool.inputSchema as object,
      }));

      // Cache the tools
      this.toolsCache.set(server.id, tools);

      return tools;
    } finally {
      // Always close the connection after listing tools
      try {
        await client.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  private async createConnection(server: McpServer): Promise<McpConnection> {
    const transport = new StreamableHTTPClientTransport(
      new URL(server.url),
      {
        requestInit: {
          headers: this.buildHeaders(server),
        },
      }
    );

    const client = new Client({
      name: 'eval-tool',
      version: '1.0.0',
    });

    await client.connect(transport);

    return { client, server };
  }

  async disconnect(serverId: string): Promise<void> {
    // Just remove from cache - connections are per-call now
    this.serverConfigs.delete(serverId);
    this.toolsCache.delete(serverId);
  }

  async disconnectAll(): Promise<void> {
    this.serverConfigs.clear();
    this.toolsCache.clear();
  }

  async testConnection(
    server: McpServer
  ): Promise<{ success: boolean; tools?: McpToolDefinition[]; error?: string }> {
    try {
      const tools = await this.connect(server);
      return { success: true, tools };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Connection failed',
      };
    }
  }

  async listTools(serverId: string): Promise<McpToolDefinition[]> {
    const cached = this.toolsCache.get(serverId);
    if (cached) {
      return cached;
    }

    const server = this.serverConfigs.get(serverId);
    if (!server) {
      throw new Error(`Server ${serverId} not found`);
    }

    return this.connect(server);
  }

  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<{ output: string; error?: string; durationMs: number }> {
    const startTime = Date.now();
    const server = this.serverConfigs.get(serverId);

    if (!server) {
      return {
        output: '',
        error: `Server ${serverId} not configured`,
        durationMs: Date.now() - startTime,
      };
    }

    let lastError: string = 'Unknown error';

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let client: Client | null = null;

      try {
        // Create a fresh connection for each tool call
        const connection = await this.createConnection(server);
        client = connection.client;

        const result = await Promise.race([
          client.callTool({ name: toolName, arguments: args }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Tool call timeout')), TOOL_CALL_TIMEOUT)
          ),
        ]);

        const durationMs = Date.now() - startTime;

        // Extract content from result
        let output = '';

        // Check for structuredContent first (tools with output schemas)
        const anyResult = result as Record<string, unknown>;
        if (anyResult.structuredContent) {
          output = typeof anyResult.structuredContent === 'string'
            ? anyResult.structuredContent
            : JSON.stringify(anyResult.structuredContent, null, 2);
        } else if (result.content && Array.isArray(result.content)) {
          const parts: string[] = [];
          for (const item of result.content) {
            if (item.type === 'text' && typeof item.text === 'string') {
              parts.push(item.text);
            } else if (item.type === 'image') {
              parts.push('[Image data]');
            } else if (item.type === 'resource') {
              parts.push(`[Resource: ${item.resource?.uri || 'unknown'}]`);
            } else {
              // Fallback: stringify unknown content types
              parts.push(JSON.stringify(item));
            }
          }
          output = parts.join('\n');
        } else if (result.content) {
          // If content is not an array, stringify it
          output = typeof result.content === 'string'
            ? result.content
            : JSON.stringify(result.content, null, 2);
        } else {
          // Last resort: check if there's anything else in the result we can show
          const rest = Object.fromEntries(
            Object.entries(anyResult).filter(([key]) => key !== 'isError')
          );
          if (Object.keys(rest).length > 0) {
            output = JSON.stringify(rest, null, 2);
          }
        }

        if (result.isError) {
          const errorMsg = output || 'Tool call failed';
          return { output: '', error: errorMsg, durationMs };
        }

        return { output: output || '(empty response)', durationMs };
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : 'Unknown error';
        lastError = errorMsg;

        if (attempt < MAX_RETRIES) {
          console.log(`Tool call failed (attempt ${attempt + 1}): ${errorMsg}, retrying...`);
          // Small delay before retry
          await new Promise(resolve => setTimeout(resolve, 500));
          continue;
        }
      } finally {
        // Always close the connection
        if (client) {
          try {
            await client.close();
          } catch {
            // Ignore close errors
          }
        }
      }
    }

    // All retries exhausted
    const durationMs = Date.now() - startTime;
    return {
      output: '',
      error: `${lastError} (after ${MAX_RETRIES + 1} attempts)`,
      durationMs,
    };
  }

  isConnected(serverId: string): boolean {
    return this.serverConfigs.has(serverId);
  }

  private buildHeaders(server: McpServer): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    switch (server.auth.type) {
      case 'api_key':
        if (server.auth.apiKey) {
          headers['X-API-Key'] = server.auth.apiKey;
        }
        break;
      case 'bearer':
        if (server.auth.bearerToken) {
          headers['Authorization'] = `Bearer ${server.auth.bearerToken}`;
        }
        break;
      case 'custom_headers':
        if (server.auth.customHeaders) {
          Object.assign(headers, server.auth.customHeaders);
        }
        break;
    }

    return headers;
  }
}

export const mcpClientManager = new McpClientManager();
