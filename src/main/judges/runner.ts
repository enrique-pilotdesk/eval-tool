/**
 * Judge Runner Module
 *
 * Unified judge execution using AI SDK's generateText with Output.object for structured output.
 * Eliminates ~400 LOC of duplicated judge calling and response parsing code.
 */

import { generateText, Output } from 'ai';
import { z } from 'zod';
import { getModel, isProviderSupported } from '../ai/provider';
import {
  buildEvaluationJudgePrompt,
  buildWorkflowJudgePrompt,
  buildStepEvaluationPrompt,
} from './prompts';
import type {
  Judge,
  JudgeResult,
  TestPrompt,
  EvaluationResult,
  Workflow,
  WorkflowExecution,
} from '../../shared/types';
import type { SupportedProvider } from '../ai/types';

// Zod schemas for structured judge outputs
const binaryJudgeSchema = z.object({
  passed: z.boolean(),
  reasoning: z.string(),
});

const numericJudgeSchema = z.object({
  score: z.number(),
  reasoning: z.string(),
});

const rubricJudgeSchema = z.object({
  score: z.number(),
  criteria: z.record(z.string(), z.number()),
  reasoning: z.string(),
});

const stepEvaluationSchema = z.object({
  status: z.enum(['complete', 'needs_info', 'failed']),
  reason: z.string().optional(),
  missingInfo: z.string().optional(),
});

export type StepEvaluationResult = z.infer<typeof stepEvaluationSchema> & {
  evaluationError?: string;
};

/**
 * Runs judge evaluation for a test prompt result.
 */
export async function runEvaluationJudge(
  judge: Judge,
  prompt: TestPrompt,
  result: EvaluationResult
): Promise<JudgeResult> {
  const judgePrompt = buildEvaluationJudgePrompt(judge, prompt, result);
  return runJudgeWithPrompt(judge, judgePrompt);
}

/**
 * Runs judge evaluation for a workflow execution.
 */
export async function runWorkflowJudge(
  judge: Judge,
  workflow: Workflow,
  execution: WorkflowExecution
): Promise<JudgeResult> {
  const judgePrompt = buildWorkflowJudgePrompt(judge, workflow, execution);
  return runJudgeWithPrompt(judge, judgePrompt);
}

/**
 * Internal function to run judge with a pre-built prompt.
 */
async function runJudgeWithPrompt(judge: Judge, prompt: string): Promise<JudgeResult> {
  if (!isProviderSupported(judge.provider)) {
    throw new Error(`Unsupported judge provider: ${judge.provider}`);
  }

  const model = getModel(judge.provider as SupportedProvider, judge.model);

  try {
    switch (judge.scoringMethod) {
      case 'binary': {
        const { output } = await generateText({
          model,
          output: Output.object({ schema: binaryJudgeSchema }),
          system: judge.systemPrompt,
          prompt,
        });

        if (!output) {
          throw new Error('No output from judge');
        }

        return {
          passed: output.passed,
          reasoning: output.reasoning,
        };
      }

      case 'numeric': {
        const { output } = await generateText({
          model,
          output: Output.object({ schema: numericJudgeSchema }),
          system: judge.systemPrompt,
          prompt,
        });

        if (!output) {
          throw new Error('No output from judge');
        }

        const passThreshold = judge.numericConfig?.passThreshold ?? 7;
        return {
          score: output.score,
          passed: output.score >= passThreshold,
          reasoning: output.reasoning,
        };
      }

      case 'rubric': {
        const { output } = await generateText({
          model,
          output: Output.object({ schema: rubricJudgeSchema }),
          system: judge.systemPrompt,
          prompt,
        });

        if (!output) {
          throw new Error('No output from judge');
        }

        const maxScore = judge.rubric?.maxScore ?? 10;
        return {
          score: output.score,
          criteria: output.criteria,
          passed: output.score >= maxScore * 0.7,
          reasoning: output.reasoning,
        };
      }

      default:
        throw new Error(`Unknown scoring method: ${judge.scoringMethod}`);
    }
  } catch (error) {
    // Fallback to text generation and parsing if structured output fails
    return runJudgeWithTextFallback(judge, prompt);
  }
}

/**
 * Fallback judge execution using text generation when structured output fails.
 */
async function runJudgeWithTextFallback(
  judge: Judge,
  prompt: string
): Promise<JudgeResult> {
  const model = getModel(judge.provider as SupportedProvider, judge.model);

  const { text } = await generateText({
    model,
    system: judge.systemPrompt,
    prompt,
    maxOutputTokens: 1024,
  });

  return parseJudgeResponse(judge, text);
}

/**
 * Parses a judge text response into a JudgeResult.
 * Used as fallback when structured output fails.
 */
function parseJudgeResponse(judge: Judge, response: string): JudgeResult {
  try {
    // Try to extract JSON from the response
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);

      const result: JudgeResult = {
        reasoning: parsed.reasoning || response,
      };

      if (judge.scoringMethod === 'binary') {
        result.passed = parsed.passed === true;
      } else if (parsed.score !== undefined) {
        result.score = parsed.score;
        // For numeric, use configured threshold; for rubric, use 70% of max
        if (judge.scoringMethod === 'numeric') {
          const passThreshold = judge.numericConfig?.passThreshold ?? 7;
          result.passed = parsed.score >= passThreshold;
        } else if (judge.rubric) {
          result.passed = parsed.score >= judge.rubric.maxScore * 0.7;
        }
      }

      if (parsed.criteria) {
        result.criteria = parsed.criteria;
      }

      return result;
    }
  } catch {
    // Fall through to default
  }

  // Fallback: try to infer from text
  const lowerResponse = response.toLowerCase();
  return {
    reasoning: response,
    passed: lowerResponse.includes('pass') && !lowerResponse.includes('fail'),
  };
}

/**
 * Evaluates a workflow step output to determine if it completed successfully.
 * Used for multi-turn conversation handling in workflows.
 */
export async function evaluateStepOutput(
  output: string,
  originalPrompt: string,
  provider: SupportedProvider,
  modelId: string
): Promise<StepEvaluationResult> {
  // Quick check for empty output
  if (!output || output.trim().length === 0) {
    return { status: 'failed', reason: 'Empty response' };
  }

  const model = getModel(provider, modelId);
  const evaluationPrompt = buildStepEvaluationPrompt(output, originalPrompt);

  try {
    const { output: result } = await generateText({
      model,
      output: Output.object({ schema: stepEvaluationSchema }),
      prompt: evaluationPrompt,
      maxOutputTokens: 500,
    });

    if (!result) {
      return { status: 'complete', reason: 'Could not parse evaluation response' };
    }

    return result;
  } catch (error) {
    // Fallback to text-based evaluation
    try {
      const { text } = await generateText({
        model,
        prompt: evaluationPrompt,
        maxOutputTokens: 500,
      });

      // Parse JSON from response
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          status: parsed.status === 'needs_info' ? 'needs_info' :
                  parsed.status === 'failed' ? 'failed' : 'complete',
          reason: parsed.reason,
          missingInfo: parsed.missingInfo,
        };
      }

      // No valid JSON found
      return { status: 'complete', reason: 'Could not parse evaluation response' };
    } catch (innerError) {
      const errorMessage = innerError instanceof Error ? innerError.message : String(innerError);
      return {
        status: 'failed',
        reason: 'Evaluation failed',
        evaluationError: errorMessage,
      };
    }
  }
}
