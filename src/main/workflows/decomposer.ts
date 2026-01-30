/**
 * Workflow Decomposer Module
 *
 * Decomposes complex tasks into discrete workflow steps using AI.
 * Refactored to use AI SDK instead of raw HTTPS calls.
 */

import { generateText } from 'ai';
import { getModel, isProviderSupported } from '../ai/provider';
import type { Agent, WorkflowStep, StepRetryPolicy, WorkflowVariable } from '../../shared/types';
import type { SupportedProvider } from '../ai/types';

const DEFAULT_RETRY_POLICY: StepRetryPolicy = {
  mode: 'skip',
  maxRetries: 0,
};

interface DecompositionResult {
  steps: WorkflowStep[];
  error?: string;
}

const DECOMPOSITION_SYSTEM_PROMPT = `You are a workflow decomposition assistant. Your job is to break down complex tasks into a sequence of discrete, executable steps.

Each step should:
1. Have a clear, actionable name
2. Include a detailed prompt that an AI agent can execute
3. Define any output variables that subsequent steps might need
4. Be atomic - one logical action per step

When decomposing tasks:
- Think through the logical sequence of actions needed
- Consider what information each step will produce that later steps need
- Use variable references like {{step[0].output}} or {{step[0].variable_name}} to pass data between steps
- Keep steps focused and specific

Output your response as a JSON array of steps with this structure:
{
  "steps": [
    {
      "name": "Step name",
      "prompt": "Detailed prompt for the AI agent to execute this step. Use {{step[N].output}} or {{step[N].variable_name}} to reference outputs from previous steps.",
      "expectedOutputDescription": "Description of what this step should produce",
      "outputVariables": [
        {
          "name": "variable_name",
          "extractionMethod": "full_output" | "json_path" | "regex",
          "extractionPattern": "optional pattern for json_path or regex"
        }
      ]
    }
  ]
}

Example task: "Research a topic and write a summary email"
Example decomposition:
{
  "steps": [
    {
      "name": "Research the topic",
      "prompt": "Research and gather key information about [topic]. Provide a comprehensive overview with the most important facts, recent developments, and relevant context.",
      "expectedOutputDescription": "A detailed research summary with key facts and findings",
      "outputVariables": [
        {
          "name": "research_findings",
          "extractionMethod": "full_output"
        }
      ]
    },
    {
      "name": "Draft summary email",
      "prompt": "Based on the following research findings, write a professional summary email:\\n\\n{{step[0].research_findings}}\\n\\nThe email should be concise, highlight the key points, and be suitable for sharing with colleagues.",
      "expectedOutputDescription": "A formatted email with subject line and body",
      "outputVariables": [
        {
          "name": "email_content",
          "extractionMethod": "full_output"
        }
      ]
    }
  ]
}

Only output valid JSON. Do not include any explanation before or after the JSON.`;

export class WorkflowDecomposer {
  async decompose(task: string, agent: Agent): Promise<DecompositionResult> {
    try {
      if (!isProviderSupported(agent.provider)) {
        throw new Error(`Unsupported provider: ${agent.provider}`);
      }

      const model = getModel(agent.provider as SupportedProvider, agent.model);
      const userPrompt = `Decompose this task into executable steps:\n\n${task}`;

      const result = await generateText({
        model,
        system: DECOMPOSITION_SYSTEM_PROMPT,
        prompt: userPrompt,
        maxOutputTokens: 4096,
        temperature: 0.7,
      });

      // Parse the JSON response
      const parsed = this.parseResponse(result.text);
      if (!parsed.steps || !Array.isArray(parsed.steps)) {
        throw new Error('Invalid response format: expected steps array');
      }

      // Convert to WorkflowStep objects with proper structure
      type ParsedStep = {
        name?: string;
        prompt?: string;
        expectedOutputDescription?: string;
        outputVariables?: Array<{
          name: string;
          extractionMethod?: 'full_output' | 'json_path' | 'regex';
          extractionPattern?: string;
        }>;
      };

      const steps: WorkflowStep[] = (parsed.steps as ParsedStep[]).map((step, index) => ({
        id: crypto.randomUUID(),
        name: step.name || `Step ${index + 1}`,
        prompt: step.prompt || '',
        expectedOutputDescription: step.expectedOutputDescription,
        outputVariables: this.normalizeOutputVariables(step.outputVariables),
        retryPolicy: { ...DEFAULT_RETRY_POLICY },
        order: index,
      }));

      return { steps };
    } catch (error) {
      return {
        steps: [],
        error: error instanceof Error ? error.message : 'Unknown error during decomposition',
      };
    }
  }

  private normalizeOutputVariables(
    variables?: Array<{
      name: string;
      extractionMethod?: 'full_output' | 'json_path' | 'regex';
      extractionPattern?: string;
    }>
  ): WorkflowVariable[] {
    if (!variables || !Array.isArray(variables)) {
      return [];
    }

    return variables.map((v) => ({
      name: v.name || 'output',
      extractionMethod: v.extractionMethod || 'full_output',
      extractionPattern: v.extractionPattern,
    }));
  }

  private parseResponse(response: string): { steps: unknown[] } {
    // Try to extract JSON from the response
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }

    // Try parsing as a JSON array directly
    const arrayMatch = response.match(/\[[\s\S]*\]/);
    if (arrayMatch) {
      return { steps: JSON.parse(arrayMatch[0]) };
    }

    throw new Error('Could not parse decomposition response as JSON');
  }
}

export const workflowDecomposer = new WorkflowDecomposer();
