import https from 'node:https';
import { storage } from './storage';
import { mcpClientManager } from './mcpClient';
import type {
  Agent,
  McpServer,
  McpToolDefinition,
  ToolCall,
  TokenUsage,
} from '../shared/types';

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

    const settings = await storage.getSettings();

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

    try {
      const toolCalls: ToolCall[] = [];
      const tools = this.buildToolDefinitions(mcpServers);
      const serverMap = new Map(mcpServers.map((s) => [s.id, s]));

      let result: { output: string; tokenUsage?: TokenUsage };

      if (agent.provider === 'openai') {
        result = await this.callOpenAIWithToolsStreaming(
          agent,
          input,
          history,
          settings.apiKeys.openai || '',
          tools,
          serverMap,
          toolCalls
        );
      } else if (agent.provider === 'anthropic') {
        result = await this.callAnthropicWithToolsStreaming(
          agent,
          input,
          history,
          settings.apiKeys.anthropic || '',
          tools,
          serverMap,
          toolCalls
        );
      } else {
        throw new Error(`Unsupported provider: ${agent.provider}`);
      }

      this.emit({ type: 'done' });

      return {
        output: result.output,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        model: agent.model,
        tokenUsage: result.tokenUsage,
      };
    } finally {
      await mcpClientManager.disconnectAll();
    }
  }

  private buildToolDefinitions(
    mcpServers: McpServer[]
  ): { serverId: string; tool: McpToolDefinition }[] {
    const tools: { serverId: string; tool: McpToolDefinition }[] = [];
    for (const server of mcpServers) {
      for (const tool of server.availableTools) {
        tools.push({ serverId: server.id, tool });
      }
    }
    return tools;
  }

  private async callAnthropicWithToolsStreaming(
    agent: Agent,
    input: string,
    history: ConversationMessage[],
    apiKey: string,
    tools: { serverId: string; tool: McpToolDefinition }[],
    serverMap: Map<string, McpServer>,
    toolCallsTracker: ToolCall[]
  ): Promise<{ output: string; tokenUsage?: TokenUsage }> {
    if (!apiKey) {
      throw new Error('Anthropic API key not configured');
    }

    const anthropicTools = tools.map(({ tool }) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));

    const toolToServer = new Map<string, string>();
    for (const { serverId, tool } of tools) {
      toolToServer.set(tool.name, serverId);
    }

    const messages: Array<{ role: string; content: unknown }> = [
      ...history.map((msg) => ({ role: msg.role, content: msg.content })),
      { role: 'user', content: input },
    ];

    let finalOutput = '';
    const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    const maxIterations = 20;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const response = await this.callAnthropicStreaming(agent, messages, anthropicTools, apiKey);

      if (response.tokenUsage) {
        totalTokenUsage.inputTokens += response.tokenUsage.inputTokens;
        totalTokenUsage.outputTokens += response.tokenUsage.outputTokens;
      }

      const toolUseBlocks = response.content.filter(
        (block: { type: string }) => block.type === 'tool_use'
      );

      const textBlocks = response.content.filter(
        (block: { type: string }) => block.type === 'text'
      );
      if (textBlocks.length > 0) {
        finalOutput = textBlocks.map((b: { text?: string }) => b.text || '').join('\n');
      }

      if (toolUseBlocks.length === 0 || response.stopReason === 'end_turn') {
        break;
      }

      messages.push({ role: 'assistant', content: response.content });

      const toolResults: Array<{ type: 'tool_result'; tool_use_id: string; content: string }> = [];

      for (const toolUse of toolUseBlocks) {
        const toolName = toolUse.name || 'unknown';
        const toolId = toolUse.id || crypto.randomUUID();
        const serverId = toolToServer.get(toolName);
        const server = serverId ? serverMap.get(serverId) : undefined;

        const toolCall: ToolCall = {
          id: crypto.randomUUID(),
          toolName,
          serverId: serverId || 'unknown',
          serverName: server?.name || 'Unknown Server',
          input: toolUse.input as Record<string, unknown>,
        };

        // Emit tool start
        this.emit({ type: 'tool_start', toolCall });

        if (serverId) {
          const result = await mcpClientManager.callTool(
            serverId,
            toolName,
            toolUse.input as Record<string, unknown>
          );
          toolCall.output = result.output;
          toolCall.error = result.error;
          toolCall.durationMs = result.durationMs;

          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolId,
            content: result.error || result.output,
          });
        } else {
          toolCall.error = 'Server not found';
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolId,
            content: 'Error: Server not found',
          });
        }

        // Emit tool end
        this.emit({ type: 'tool_end', toolCall });
        toolCallsTracker.push(toolCall);
      }

      messages.push({ role: 'user', content: toolResults });
    }

    return {
      output: finalOutput,
      tokenUsage: totalTokenUsage.inputTokens > 0 ? totalTokenUsage : undefined,
    };
  }

  private callAnthropicStreaming(
    agent: Agent,
    messages: Array<{ role: string; content: unknown }>,
    tools: Array<{ name: string; description: string; input_schema: object }>,
    apiKey: string
  ): Promise<{
    content: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }>;
    stopReason: string;
    tokenUsage?: TokenUsage;
  }> {
    return new Promise((resolve, reject) => {
      const body: Record<string, unknown> = {
        model: agent.model,
        max_tokens: agent.parameters.maxTokens ?? 4096,
        messages,
        stream: true,
      };

      if (agent.systemPrompt) {
        body.system = agent.systemPrompt;
      }

      if (tools.length > 0) {
        body.tools = tools;
      }

      const postData = JSON.stringify(body);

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
          if (res.statusCode !== 200) {
            let errorData = '';
            res.on('data', (chunk) => { errorData += chunk; });
            res.on('end', () => {
              try {
                const parsed = JSON.parse(errorData);
                reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
              } catch {
                reject(new Error(`HTTP ${res.statusCode}: ${errorData}`));
              }
            });
            return;
          }

          const content: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }> = [];
          let stopReason = 'end_turn';
          let currentTextBlock: { type: 'text'; text: string } | null = null;
          let currentToolBlock: { type: 'tool_use'; id: string; name: string; input: unknown } | null = null;
          let inputJsonBuffer = '';
          const tokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };

          let buffer = '';

          res.on('data', (chunk) => {
            buffer += chunk.toString();

            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              const data = line.slice(6);
              if (data === '[DONE]') continue;

              try {
                const event = JSON.parse(data);

                switch (event.type) {
                  case 'message_start':
                    if (event.message?.usage?.input_tokens) {
                      tokenUsage.inputTokens = event.message.usage.input_tokens;
                    }
                    break;

                  case 'content_block_start':
                    if (event.content_block?.type === 'text') {
                      currentTextBlock = { type: 'text', text: '' };
                    } else if (event.content_block?.type === 'tool_use') {
                      currentToolBlock = {
                        type: 'tool_use',
                        id: event.content_block.id,
                        name: event.content_block.name,
                        input: {},
                      };
                      inputJsonBuffer = '';
                    }
                    break;

                  case 'content_block_delta':
                    if (event.delta?.type === 'text_delta' && currentTextBlock) {
                      currentTextBlock.text += event.delta.text;
                      this.emit({ type: 'text', content: event.delta.text });
                    } else if (event.delta?.type === 'input_json_delta' && currentToolBlock) {
                      inputJsonBuffer += event.delta.partial_json;
                    }
                    break;

                  case 'content_block_stop':
                    if (currentTextBlock) {
                      content.push(currentTextBlock);
                      currentTextBlock = null;
                    } else if (currentToolBlock) {
                      try {
                        currentToolBlock.input = JSON.parse(inputJsonBuffer || '{}');
                      } catch {
                        currentToolBlock.input = {};
                      }
                      content.push(currentToolBlock);
                      currentToolBlock = null;
                      inputJsonBuffer = '';
                    }
                    break;

                  case 'message_delta':
                    if (event.delta?.stop_reason) {
                      stopReason = event.delta.stop_reason;
                    }
                    if (event.usage?.output_tokens) {
                      tokenUsage.outputTokens = event.usage.output_tokens;
                    }
                    break;
                }
              } catch {
                // Ignore parse errors for incomplete chunks
              }
            }
          });

          res.on('end', () => {
            resolve({
              content,
              stopReason,
              tokenUsage: tokenUsage.inputTokens > 0 || tokenUsage.outputTokens > 0 ? tokenUsage : undefined,
            });
          });

          res.on('error', (e) => {
            reject(new Error(e.message));
          });
        }
      );

      req.on('error', (e) => {
        reject(new Error(e.message));
      });

      req.write(postData);
      req.end();
    });
  }

  private async callOpenAIWithToolsStreaming(
    agent: Agent,
    input: string,
    history: ConversationMessage[],
    apiKey: string,
    tools: { serverId: string; tool: McpToolDefinition }[],
    serverMap: Map<string, McpServer>,
    toolCallsTracker: ToolCall[]
  ): Promise<{ output: string; tokenUsage?: TokenUsage }> {
    if (!apiKey) {
      throw new Error('OpenAI API key not configured');
    }

    const openaiTools = tools.map(({ tool }) => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      },
    }));

    const toolToServer = new Map<string, string>();
    for (const { serverId, tool } of tools) {
      toolToServer.set(tool.name, serverId);
    }

    const messages: Array<{
      role: string;
      content?: string | null;
      tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
      tool_call_id?: string;
    }> = [];

    if (agent.systemPrompt) {
      messages.push({ role: 'system', content: agent.systemPrompt });
    }

    for (const msg of history) {
      messages.push({ role: msg.role, content: msg.content });
    }

    messages.push({ role: 'user', content: input });

    let finalOutput = '';
    const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    const maxIterations = 20;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const response = await this.callOpenAIStreaming(agent, messages, openaiTools, apiKey);

      if (response.tokenUsage) {
        totalTokenUsage.inputTokens += response.tokenUsage.inputTokens;
        totalTokenUsage.outputTokens += response.tokenUsage.outputTokens;
      }

      if (response.content) {
        finalOutput = response.content;
      }

      if (!response.toolCalls || response.toolCalls.length === 0) {
        break;
      }

      messages.push({
        role: 'assistant',
        content: response.content || null,
        tool_calls: response.toolCalls,
      });

      for (const toolCall of response.toolCalls) {
        const serverId = toolToServer.get(toolCall.function.name);
        const server = serverId ? serverMap.get(serverId) : undefined;

        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(toolCall.function.arguments || '{}');
        } catch {
          // Invalid JSON
        }

        const trackedCall: ToolCall = {
          id: crypto.randomUUID(),
          toolName: toolCall.function.name,
          serverId: serverId || 'unknown',
          serverName: server?.name || 'Unknown Server',
          input: args,
        };

        this.emit({ type: 'tool_start', toolCall: trackedCall });

        let resultContent = '';

        if (serverId) {
          const result = await mcpClientManager.callTool(serverId, toolCall.function.name, args);
          trackedCall.output = result.output;
          trackedCall.error = result.error;
          trackedCall.durationMs = result.durationMs;
          resultContent = result.error || result.output;
        } else {
          trackedCall.error = 'Server not found';
          resultContent = 'Error: Server not found';
        }

        this.emit({ type: 'tool_end', toolCall: trackedCall });
        toolCallsTracker.push(trackedCall);

        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: resultContent,
        });
      }
    }

    return {
      output: finalOutput,
      tokenUsage: totalTokenUsage.inputTokens > 0 ? totalTokenUsage : undefined,
    };
  }

  private callOpenAIStreaming(
    agent: Agent,
    messages: Array<{
      role: string;
      content?: string | null;
      tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
      tool_call_id?: string;
    }>,
    tools: Array<{
      type: 'function';
      function: { name: string; description: string; parameters: object };
    }>,
    apiKey: string
  ): Promise<{
    content?: string;
    toolCalls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
    tokenUsage?: TokenUsage;
  }> {
    return new Promise((resolve, reject) => {
      const body: Record<string, unknown> = {
        model: agent.model,
        messages,
        temperature: agent.parameters.temperature ?? 0.7,
        max_tokens: agent.parameters.maxTokens ?? 4096,
        stream: true,
        stream_options: { include_usage: true },
      };

      if (tools.length > 0) {
        body.tools = tools;
      }

      const postData = JSON.stringify(body);

      const req = https.request(
        {
          hostname: 'api.openai.com',
          port: 443,
          path: '/v1/chat/completions',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData),
            Authorization: `Bearer ${apiKey}`,
          },
        },
        (res) => {
          if (res.statusCode !== 200) {
            let errorData = '';
            res.on('data', (chunk) => { errorData += chunk; });
            res.on('end', () => {
              try {
                const parsed = JSON.parse(errorData);
                reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
              } catch {
                reject(new Error(`HTTP ${res.statusCode}: ${errorData}`));
              }
            });
            return;
          }

          let content = '';
          const toolCalls: Map<number, { id: string; type: string; function: { name: string; arguments: string } }> = new Map();
          let tokenUsage: TokenUsage | undefined;

          let buffer = '';

          res.on('data', (chunk) => {
            buffer += chunk.toString();

            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              const data = line.slice(6);
              if (data === '[DONE]') continue;

              try {
                const event = JSON.parse(data);
                const delta = event.choices?.[0]?.delta;

                if (delta?.content) {
                  content += delta.content;
                  this.emit({ type: 'text', content: delta.content });
                }

                if (delta?.tool_calls) {
                  for (const tc of delta.tool_calls) {
                    const index = tc.index;
                    if (!toolCalls.has(index)) {
                      toolCalls.set(index, {
                        id: tc.id || '',
                        type: tc.type || 'function',
                        function: { name: tc.function?.name || '', arguments: '' },
                      });
                    }
                    const existing = toolCalls.get(index);
                    if (!existing) continue;
                    if (tc.id) existing.id = tc.id;
                    if (tc.function?.name) existing.function.name = tc.function.name;
                    if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
                  }
                }

                // Extract usage from final chunk
                if (event.usage) {
                  tokenUsage = {
                    inputTokens: event.usage.prompt_tokens || 0,
                    outputTokens: event.usage.completion_tokens || 0,
                  };
                }
              } catch {
                // Ignore parse errors
              }
            }
          });

          res.on('end', () => {
            resolve({
              content: content || undefined,
              toolCalls: toolCalls.size > 0 ? Array.from(toolCalls.values()) : undefined,
              tokenUsage,
            });
          });

          res.on('error', (e) => {
            reject(new Error(e.message));
          });
        }
      );

      req.on('error', (e) => {
        reject(new Error(e.message));
      });

      req.write(postData);
      req.end();
    });
  }
}

export const playgroundRunner = new PlaygroundRunner();
