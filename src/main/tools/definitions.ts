/**
 * Tool Definitions Module
 *
 * Unified tool schema building extracted from evaluationRunner and workflowRunner.
 * Eliminates ~100 LOC of duplicated buildToolDefinitions code.
 */

import type { McpServer, McpToolDefinition } from '../../shared/types';

export interface ToolWithServer {
  serverId: string;
  tool: McpToolDefinition;
}

/**
 * Builds a flat list of tool definitions from MCP servers.
 * Each tool is associated with its server ID for routing tool calls.
 */
export function buildToolDefinitions(mcpServers: McpServer[]): ToolWithServer[] {
  const tools: ToolWithServer[] = [];

  for (const server of mcpServers) {
    if (!server.availableTools) continue;

    for (const tool of server.availableTools) {
      tools.push({ serverId: server.id, tool });
    }
  }

  return tools;
}

/**
 * Creates a map from tool name to server ID for quick lookups.
 */
export function createToolToServerMap(tools: ToolWithServer[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const { serverId, tool } of tools) {
    map.set(tool.name, serverId);
  }
  return map;
}

/**
 * Creates a map from server ID to server info for quick lookups.
 */
export function createServerMap(mcpServers: McpServer[]): Map<string, McpServer> {
  return new Map(mcpServers.map((s) => [s.id, s]));
}

/**
 * Converts MCP tool definitions to Anthropic tool format.
 */
export function toAnthropicTools(tools: ToolWithServer[]): Array<{
  name: string;
  description: string;
  input_schema: object;
}> {
  return tools.map(({ tool }) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema,
  }));
}

/**
 * Converts MCP tool definitions to OpenAI tool format.
 */
export function toOpenAITools(tools: ToolWithServer[]): Array<{
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: object;
  };
}> {
  return tools.map(({ tool }) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  }));
}
