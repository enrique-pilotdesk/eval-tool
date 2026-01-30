/**
 * Playground Runner Module (Refactored)
 *
 * Handles interactive chat sessions with streaming support.
 * Reduced from 661 lines by using shared AI SDK-based modules.
 */

import { storage } from '../storage';
import { mcpClientManager } from '../mcpClient';
import { runAgentStreaming } from '../ai/agent';
import { buildToolDefinitions, createServerMap } from '../tools/definitions';
import type {
  Agent,
  McpServer,
  ToolCall,
  TokenUsage,
} from '../../shared/types';
import type { SupportedProvider } from '../ai/types';

interface ConversationMessage {
  role: string;
  content: string;
}

type StreamCallback = (data: {
  type: 'text' | 'tool_start' | 'tool_end' | 'done' | 'error';
  content?: string;
  toolCall?: ToolCall;
}) => void;

class PlaygroundRunner {
  private streamCallback: StreamCallback | null = null;

  setStreamCallback(callback: StreamCallback | null) {
    this.streamCallback = callback;
  }

  private emit(data: Parameters<StreamCallback>[0]) {
    if (this.streamCallback) {
      this.streamCallback(data);
    }
  }

  async run(
    agentId: string,
    input: string,
    history: ConversationMessage[]
  ): Promise<{ output: string; toolCalls?: ToolCall[]; model: string; tokenUsage?: TokenUsage }> {
    const agent = await storage.read<Agent>('agents', agentId);
    if (!agent) {
      throw new Error('Agent not found');
    }

    const mcpServers = await this.loadMcpServers(agent);

    try {
      const tools = buildToolDefinitions(mcpServers);
      const serverMap = createServerMap(mcpServers);

      const result = await runAgentStreaming({
        config: {
          provider: agent.provider as SupportedProvider,
          model: agent.model,
          systemPrompt: agent.systemPrompt,
          maxTokens: agent.parameters.maxTokens ?? 4096,
          temperature: agent.parameters.temperature,
        },
        prompt: input,
        history: history.map(h => ({
          role: h.role as 'user' | 'assistant',
          content: h.content,
        })),
        tools,
        serverMap: new Map(Array.from(serverMap.entries()).map(([k, v]) => [k, { name: v.name }])),
        maxSteps: 20,
        onStream: (chunk) => {
          this.emit({ type: 'text', content: chunk });
        },
      });

      // Emit tool events for all tool calls
      if (result.toolCalls) {
        for (const tc of result.toolCalls) {
          this.emit({ type: 'tool_start', toolCall: tc });
          this.emit({ type: 'tool_end', toolCall: tc });
        }
      }

      this.emit({ type: 'done' });

      return {
        output: result.output,
        toolCalls: result.toolCalls,
        model: agent.model,
        tokenUsage: result.tokenUsage,
      };
    } finally {
      await mcpClientManager.disconnectAll();
    }
  }

  private async loadMcpServers(agent: Agent): Promise<McpServer[]> {
    const mcpServers: McpServer[] = [];
    if (agent.mcpServerIds && agent.mcpServerIds.length > 0) {
      for (const serverId of agent.mcpServerIds) {
        const server = await storage.read<McpServer>('mcpServers', serverId);
        if (server && server.enabled) {
          try {
            const tools = await mcpClientManager.connect(server);
            server.availableTools = tools;
            mcpServers.push(server);
          } catch (error) {
            console.error(`Failed to connect to MCP server ${server.name}:`, error);
          }
        }
      }
    }
    return mcpServers;
  }
}

export const playgroundRunner = new PlaygroundRunner();
