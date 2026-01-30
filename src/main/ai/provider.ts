/**
 * AI SDK Provider Factory
 *
 * Unified provider abstraction supporting Anthropic, OpenAI, and Google.
 * Eliminates ~800 LOC of duplicated provider-specific code across runners.
 */

import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { LanguageModel } from 'ai';
import type { SupportedProvider } from './types';

/**
 * API keys for providers. Set these from app settings.
 */
let apiKeys: {
  anthropic?: string;
  openai?: string;
  google?: string;
} = {};

/**
 * Sets the API keys for all providers. Call this when app starts or settings change.
 */
export function setApiKeys(keys: { anthropic?: string; openai?: string; google?: string }) {
  apiKeys = { ...keys };
}

/**
 * Returns an AI SDK model instance for the given provider and model ID.
 *
 * @param provider - The AI provider (anthropic, openai, google)
 * @param modelId - The model identifier (e.g., 'claude-3-5-sonnet-20241022', 'gpt-4o')
 * @returns AI SDK LanguageModel instance
 * @throws Error if provider is not supported
 */
export function getModel(provider: SupportedProvider | string, modelId: string): LanguageModel {
  switch (provider) {
    case 'anthropic': {
      const anthropic = createAnthropic({ apiKey: apiKeys.anthropic });
      return anthropic(modelId);
    }
    case 'openai': {
      const openai = createOpenAI({ apiKey: apiKeys.openai });
      return openai(modelId);
    }
    case 'google': {
      const google = createGoogleGenerativeAI({ apiKey: apiKeys.google });
      return google(modelId);
    }
    default:
      throw new Error(`Unsupported provider: ${provider}. Supported providers: anthropic, openai, google`);
  }
}

/**
 * Checks if a provider is supported by the AI SDK integration.
 */
export function isProviderSupported(provider: string): provider is SupportedProvider {
  return ['anthropic', 'openai', 'google'].includes(provider);
}

/**
 * Returns the default model ID for a given provider.
 */
export function getDefaultModel(provider: SupportedProvider): string {
  switch (provider) {
    case 'anthropic':
      return 'claude-3-5-sonnet-20241022';
    case 'openai':
      return 'gpt-4o';
    case 'google':
      return 'gemini-1.5-pro';
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

/**
 * Returns a fast/cheap model for the provider (used for evaluations, etc.)
 */
export function getFastModel(provider: SupportedProvider): string {
  switch (provider) {
    case 'anthropic':
      return 'claude-3-5-haiku-20241022';
    case 'openai':
      return 'gpt-4o-mini';
    case 'google':
      return 'gemini-1.5-flash';
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}
