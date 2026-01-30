import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServer, McpToolDefinition } from '../shared/types';

const TOOL_CALL_TIMEOUT = 30000; // 30 seconds

interface McpConnection {
  client: Client;
  server: McpServer;
}

export class McpClientManager {
  private connections: Map<string, McpConnection> = new Map();

  async connect(server: McpServer): Promise<McpToolDefinition[]> {
    // Check if already connected
    const existing = this.connections.get(server.id);
    if (existing) {
      return this.listTools(server.id);
    }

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

    this.connections.set(server.id, { client, server });

    return this.listTools(server.id);
  }

  async disconnect(serverId: string): Promise<void> {
    const connection = this.connections.get(serverId);
    if (connection) {
      await connection.client.close();
      this.connections.delete(serverId);
    }
  }

  async disconnectAll(): Promise<void> {
    const promises = Array.from(this.connections.keys()).map((id) =>
      this.disconnect(id)
    );
    await Promise.all(promises);
  }

  async testConnection(
    server: McpServer
  ): Promise<{ success: boolean; tools?: McpToolDefinition[]; error?: string }> {
    try {
      const tools = await this.connect(server);
      await this.disconnect(server.id);
      return { success: true, tools };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Connection failed',
      };
    }
  }

  async listTools(serverId: string): Promise<McpToolDefinition[]> {
    const connection = this.connections.get(serverId);
    if (!connection) {
      throw new Error(`Not connected to server ${serverId}`);
    }

    const result = await connection.client.listTools();

    return result.tools.map((tool) => ({
      name: tool.name,
      description: tool.description || '',
      inputSchema: tool.inputSchema as object,
    }));
  }

  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<{ output: string; error?: string; durationMs: number }> {
    const connection = this.connections.get(serverId);
    if (!connection) {
      throw new Error(`Not connected to server ${serverId}`);
    }

    const startTime = Date.now();

    try {
      const result = await Promise.race([
        connection.client.callTool({ name: toolName, arguments: args }),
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
        return { output: '', error: output || 'Tool call failed', durationMs };
      }

      return { output: output || '(empty response)', durationMs };
    } catch (error) {
      const durationMs = Date.now() - startTime;
      return {
        output: '',
        error: error instanceof Error ? error.message : 'Unknown error',
        durationMs,
      };
    }
  }

  isConnected(serverId: string): boolean {
    return this.connections.has(serverId);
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
