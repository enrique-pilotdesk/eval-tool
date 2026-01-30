/**
 * Shared types for AI SDK integration
 */

import type { ToolCallPart, ToolResultPart } from 'ai';
import type { TokenUsage, ToolCall } from '../../shared/types';

export type SupportedProvider = 'anthropic' | 'openai' | 'google';

export interface AgentConfig {
  provider: SupportedProvider | 'custom';
  model: string;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface AgentRunOptions {
  config: AgentConfig;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  tools?: Record<string, unknown>;
  maxSteps?: number;
  onStepFinish?: (step: StepResult) => void;
  onTextChunk?: (chunk: string) => void;
  abortSignal?: AbortSignal;
}

export interface StepResult {
  text?: string;
  toolCalls?: ToolCallPart[];
  toolResults?: ToolResultPart[];
  usage?: {
    promptTokens: number;
    completionTokens: number;
  };
}

export interface AgentRunResult {
  output: string;
  toolCalls?: ToolCall[];
  tokenUsage?: TokenUsage;
  steps: StepResult[];
}

export interface StreamingAgentRunOptions extends AgentRunOptions {
  onTextChunk: (chunk: string) => void;
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: string;
}

export interface JudgeConfig {
  provider: SupportedProvider | 'custom';
  model: string;
  systemPrompt?: string;
}

export interface BinaryJudgeResult {
  passed: boolean;
  reasoning: string;
}

export interface NumericJudgeResult {
  score: number;
  reasoning: string;
}

export interface RubricJudgeResult {
  score: number;
  criteria: Record<string, number>;
  reasoning: string;
}
