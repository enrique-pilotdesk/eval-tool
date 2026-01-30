/**
 * AI SDK Agent Module
 *
 * Provides unified agent execution with multi-step tool calling support.
 * Replaces ~600 LOC of duplicated provider-specific calling methods.
 */

import { generateText, streamText, tool as aiTool, stepCountIs } from 'ai';
import { z } from 'zod';
import { getModel, isProviderSupported, getFastModel } from './provider';
import type { AgentConfig, ConversationMessage, SupportedProvider } from './types';
import type { TokenUsage, ToolCall, McpToolDefinition } from '../../shared/types';
import { mcpClientManager } from '../mcpClient';

const DEFAULT_MAX_STEPS = 10;
const MAX_CONSECUTIVE_FAILURES = 3;

interface ToolDefinition {
  serverId: string;
  tool: McpToolDefinition;
}

interface RunAgentOptions {
  config: AgentConfig;
  prompt: string;
  history?: ConversationMessage[];
  tools?: ToolDefinition[];
  serverMap?: Map<string, { name: string }>;
  maxSteps?: number;
  onStream?: (content: string, role: 'user' | 'assistant') => void;
  abortSignal?: AbortSignal;
}

interface RunAgentResult {
  output: string;
  toolCalls?: ToolCall[];
  tokenUsage?: TokenUsage;
}

/**
 * Converts JSON Schema property to Zod type.
 */
function jsonSchemaToZod(prop: { type?: string; description?: string }): z.ZodType {
  let zodType: z.ZodType;

  switch (prop.type) {
    case 'string':
      zodType = z.string();
      break;
    case 'number':
    case 'integer':
      zodType = z.number();
      break;
    case 'boolean':
      zodType = z.boolean();
      break;
    case 'array':
      zodType = z.array(z.unknown());
      break;
    case 'object':
      zodType = z.record(z.string(), z.unknown());
      break;
    default:
      zodType = z.unknown();
  }

  if (prop.description) {
    zodType = zodType.describe(prop.description);
  }

  return zodType;
}

/**
 * Builds tools object for AI SDK from MCP tool definitions.
 * Uses type assertion due to dynamic schema generation from MCP tools.
 */
function buildAITools(
  tools: ToolDefinition[],
  toolToServer: Map<string, string>
): Record<string, ReturnType<typeof aiTool<z.ZodObject<z.ZodRawShape>, unknown>>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const aiTools: Record<string, any> = {};

  for (const { serverId, tool } of tools) {
    toolToServer.set(tool.name, serverId);

    const inputSchema = tool.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
    const properties = inputSchema.properties || {};
    const required = inputSchema.required || [];

    // Build zod schema from JSON schema - use Record to allow mutation
    const schemaShape: Record<string, z.ZodType> = {};
    for (const [key, value] of Object.entries(properties)) {
      let zodType = jsonSchemaToZod(value as { type?: string; description?: string });
      if (!required.includes(key)) {
        zodType = zodType.optional();
      }
      schemaShape[key] = zodType;
    }

    const zodSchema = z.object(schemaShape);

    // Create tool with explicit typing to avoid inference issues
    const toolConfig = {
      description: tool.description,
      inputSchema: zodSchema,
      execute: async (input: z.infer<typeof zodSchema>) => {
        const sid = toolToServer.get(tool.name);
        if (!sid) {
          return { error: 'Server not found' };
        }

        const result = await mcpClientManager.callTool(sid, tool.name, input as Record<string, unknown>);

        if (result.error) {
          return { error: result.error };
        }

        return { output: result.output, durationMs: result.durationMs };
      },
    };

    aiTools[tool.name] = aiTool(toolConfig);
  }

  return aiTools;
}

/**
 * Runs an agent with multi-step tool calling support.
 * Uses AI SDK's generateText with stopWhen for MCP tools.
 */
export async function runAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const {
    config,
    prompt,
    history = [],
    tools = [],
    serverMap = new Map(),
    maxSteps = DEFAULT_MAX_STEPS,
    onStream,
  } = options;

  if (!isProviderSupported(config.provider)) {
    throw new Error(`Unsupported provider: ${config.provider}`);
  }

  const model = getModel(config.provider, config.model);

  // Build messages from history
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const msg of history) {
    messages.push({ role: msg.role, content: msg.content });
  }
  messages.push({ role: 'user', content: prompt });

  // Build AI SDK tools
  const toolToServer = new Map<string, string>();
  const aiTools = buildAITools(tools, toolToServer);

  const allToolCalls: ToolCall[] = [];
  const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };

  // Track consecutive failures to prevent infinite loops
  let lastFailedTool: string | null = null;
  let consecutiveFailures = 0;

  const result = await generateText({
      model,
      system: config.systemPrompt,
      messages,
      tools: Object.keys(aiTools).length > 0 ? aiTools : undefined,
      stopWhen: stepCountIs(maxSteps),
      maxOutputTokens: config.maxTokens,
      temperature: config.temperature,
      onStepFinish: ({ text, toolCalls, toolResults, usage }) => {
        // Track token usage (AI SDK v5+ uses inputTokens/outputTokens)
        if (usage) {
          totalTokenUsage.inputTokens += usage.inputTokens ?? 0;
          totalTokenUsage.outputTokens += usage.outputTokens ?? 0;
        }

        // Track tool calls (AI SDK v5+ uses 'input' instead of 'args')
        if (toolCalls) {
          for (const tc of toolCalls) {
            const serverId = toolToServer.get(tc.toolName) || 'unknown';
            const server = serverMap.get(serverId);

            const toolResult = toolResults?.find(
              (tr) => tr.toolCallId === tc.toolCallId
            );

            const trackedCall: ToolCall = {
              id: tc.toolCallId,
              toolName: tc.toolName,
              serverId,
              serverName: server?.name || 'Unknown Server',
              input: tc.input as Record<string, unknown>,
            };

            if (toolResult) {
              const res = toolResult.output as { output?: string; error?: string; durationMs?: number } | undefined;
              if (res) {
                trackedCall.output = res.output;
                trackedCall.error = res.error;
                trackedCall.durationMs = res.durationMs;

                // Track consecutive failures
                if (res.error) {
                  if (lastFailedTool === tc.toolName) {
                    consecutiveFailures++;
                  } else {
                    lastFailedTool = tc.toolName;
                    consecutiveFailures = 1;
                  }
                } else {
                  lastFailedTool = null;
                  consecutiveFailures = 0;
                }
              }
            }

            allToolCalls.push(trackedCall);
          }
        }

        // Stream text content
        if (onStream && text) {
          onStream(text, 'assistant');
        }
      },
    });

  // Check for repeated failures
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
    const lastCall = allToolCalls[allToolCalls.length - 1];
    return {
      output: `Tool "${lastFailedTool}" failed ${consecutiveFailures} consecutive times. Stopping to prevent infinite retry loop. Last error: ${lastCall?.error}`,
      toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
      tokenUsage: totalTokenUsage,
    };
  }

  return {
    output: result.text,
    toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
    tokenUsage: totalTokenUsage.inputTokens > 0 ? totalTokenUsage : undefined,
  };
}

/**
 * Runs an agent with streaming support for real-time output.
 */
export async function runAgentStreaming(options: RunAgentOptions): Promise<RunAgentResult> {
  const {
    config,
    prompt,
    history = [],
    tools = [],
    serverMap = new Map(),
    maxSteps = DEFAULT_MAX_STEPS,
    onStream,
  } = options;

  if (!isProviderSupported(config.provider)) {
    throw new Error(`Unsupported provider: ${config.provider}`);
  }

  const model = getModel(config.provider, config.model);

  // Build messages from history
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const msg of history) {
    messages.push({ role: msg.role, content: msg.content });
  }
  messages.push({ role: 'user', content: prompt });

  // Build AI SDK tools
  const toolToServer = new Map<string, string>();
  const aiTools = buildAITools(tools, toolToServer);

  const allToolCalls: ToolCall[] = [];
  const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };

  let fullText = '';

  const result = streamText({
    model,
    system: config.systemPrompt,
    messages,
    tools: Object.keys(aiTools).length > 0 ? aiTools : undefined,
    stopWhen: stepCountIs(maxSteps),
    maxOutputTokens: config.maxTokens,
    temperature: config.temperature,
    onStepFinish: ({ toolCalls, toolResults, usage }) => {
      if (usage) {
        totalTokenUsage.inputTokens += usage.inputTokens ?? 0;
        totalTokenUsage.outputTokens += usage.outputTokens ?? 0;
      }

      if (toolCalls) {
        for (const tc of toolCalls) {
          const serverId = toolToServer.get(tc.toolName) || 'unknown';
          const server = serverMap.get(serverId);

          const toolResult = toolResults?.find(
            (tr) => tr.toolCallId === tc.toolCallId
          );

          const trackedCall: ToolCall = {
            id: tc.toolCallId,
            toolName: tc.toolName,
            serverId,
            serverName: server?.name || 'Unknown Server',
            input: tc.input as Record<string, unknown>,
          };

          if (toolResult) {
            const res = toolResult.output as { output?: string; error?: string; durationMs?: number } | undefined;
            if (res) {
              trackedCall.output = res.output;
              trackedCall.error = res.error;
              trackedCall.durationMs = res.durationMs;
            }
          }

          allToolCalls.push(trackedCall);
        }
      }
    },
  });

  // Stream text chunks
  for await (const chunk of result.textStream) {
    fullText += chunk;
    if (onStream) {
      onStream(chunk, 'assistant');
    }
  }

  return {
    output: fullText,
    toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
    tokenUsage: totalTokenUsage.inputTokens > 0 ? totalTokenUsage : undefined,
  };
}

/**
 * Simple text generation without tools (for evaluation, judging, etc.)
 */
export async function generateSimpleText(
  provider: SupportedProvider,
  modelId: string,
  prompt: string,
  systemPrompt?: string
): Promise<string> {
  const model = getModel(provider, modelId);

  const result = await generateText({
    model,
    system: systemPrompt,
    prompt,
    maxOutputTokens: 500,
  });

  return result.text;
}

/**
 * Quick evaluation call using a fast model (for step completion checks, etc.)
 */
export async function evaluateWithFastModel(
  provider: SupportedProvider,
  prompt: string
): Promise<string> {
  const modelId = getFastModel(provider);
  return generateSimpleText(provider, modelId, prompt);
}
