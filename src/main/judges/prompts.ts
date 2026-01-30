/**
 * Judge Prompt Building Module
 *
 * Unified judge prompt construction extracted from evaluationRunner and workflowRunner.
 * Eliminates ~80 LOC of duplicated prompt building code.
 */

import type {
  Judge,
  TestPrompt,
  EvaluationResult,
  Workflow,
  WorkflowExecution,
  ToolCall,
} from '../../shared/types';

/**
 * Builds a judge prompt for evaluating a single test prompt response.
 * Used by evaluationRunner.
 */
export function buildEvaluationJudgePrompt(
  judge: Judge,
  prompt: TestPrompt,
  result: EvaluationResult
): string {
  let judgePrompt = `You are evaluating an AI assistant's response.

## Original Prompt
${prompt.input}

## Assistant's Response
${result.output}
`;

  // Include tool calls if any were made
  if (result.toolCalls && result.toolCalls.length > 0) {
    judgePrompt += `
## Tool Calls Made
The assistant made the following tool calls during this response:
`;
    judgePrompt += formatToolCalls(result.toolCalls);
  }

  if (prompt.expectedBehavior) {
    judgePrompt += `
## Expected Behavior
${prompt.expectedBehavior}
`;
  }

  if (prompt.expectedOutput) {
    judgePrompt += `
## Expected Output
${prompt.expectedOutput}
`;
  }

  judgePrompt += `
## Your Task
`;

  judgePrompt += buildScoringInstructions(judge);

  return judgePrompt;
}

/**
 * Builds a judge prompt for evaluating a workflow execution.
 * Used by workflowRunner.
 */
export function buildWorkflowJudgePrompt(
  judge: Judge,
  workflow: Workflow,
  execution: WorkflowExecution
): string {
  let judgePrompt = `You are evaluating the result of a multi-step workflow execution.

## Original Task
${workflow.originalTask}

## Expected Outcome
${workflow.expectedOutcome || 'Not specified'}

## Final Output
${execution.finalOutput}

## Step-by-Step Results
`;

  for (let i = 0; i < execution.stepResults.length; i++) {
    const result = execution.stepResults[i];
    judgePrompt += `
### Step ${i + 1}: ${result.stepName}
**Status:** ${result.status}
**Output:** ${result.output || '(no output)'}
${result.error ? `**Error:** ${result.error}` : ''}
`;
  }

  judgePrompt += `
## Your Task
Evaluate whether the workflow successfully accomplished the original task.
`;

  judgePrompt += buildScoringInstructions(judge);

  return judgePrompt;
}

/**
 * Builds scoring instructions based on judge configuration.
 */
function buildScoringInstructions(judge: Judge): string {
  switch (judge.scoringMethod) {
    case 'binary':
      return `Evaluate whether the response meets the expected behavior/output above.
Respond with a JSON object: {"passed": true/false, "reasoning": "your explanation"}`;

    case 'numeric': {
      const maxScore = judge.numericConfig?.maxScore ?? 10;
      const passThreshold = judge.numericConfig?.passThreshold ?? 7;
      return `Score the response from 0 to ${maxScore}.
- A score of ${passThreshold} or higher is considered passing.
- Consider accuracy, completeness, and how well it addresses the prompt.

Respond with a JSON object: {"score": <0-${maxScore}>, "reasoning": "your explanation"}`;
    }

    case 'rubric':
      if (judge.rubric) {
        let instructions = `Score the response using this rubric:\n`;
        for (const criterion of judge.rubric.criteria) {
          instructions += `- ${criterion.name} (max ${criterion.maxScore}): ${criterion.description}\n`;
        }
        instructions += `
Respond with a JSON object: {"score": <total score>, "criteria": {<criterion_name>: <score>, ...}, "reasoning": "your explanation"}`;
        return instructions;
      }
      return 'Respond with a JSON object: {"passed": true/false, "reasoning": "your explanation"}';

    default:
      return 'Respond with a JSON object: {"passed": true/false, "reasoning": "your explanation"}';
  }
}

/**
 * Formats tool calls for inclusion in judge prompts.
 */
function formatToolCalls(toolCalls: ToolCall[]): string {
  let output = '';
  for (const call of toolCalls) {
    output += `
### ${call.toolName} (${call.serverName})
**Input:** ${JSON.stringify(call.input, null, 2)}
**Output:** ${call.error ? `Error: ${call.error}` : call.output || '(no output)'}
`;
  }
  return output;
}

/**
 * Builds a simple step evaluation prompt for workflow continuation checks.
 */
export function buildStepEvaluationPrompt(
  output: string,
  originalPrompt: string
): string {
  return `You are evaluating whether an AI assistant successfully completed a task.

## Original Task
${originalPrompt}

## Assistant's Response
${output}

## Your Evaluation
Analyze the response and determine if:

1. COMPLETE - The task was FULLY completed with a final, actionable answer. The assistant did the work and provided the result.

2. NEEDS_INFO - Use this status if ANY of the following are true:
   - The assistant is asking for more information or clarification
   - The assistant is asking for confirmation before proceeding (e.g., "Please confirm", "Should I proceed?", "Let me know if this looks good")
   - The assistant says it WILL do something but hasn't done it yet (e.g., "I will now proceed to...", "I'm ready to...")
   - The assistant is waiting for user input or approval
   - The assistant presented options and is waiting for a choice

3. FAILED - The assistant explicitly failed, errored, or refused to do the task

IMPORTANT: If the assistant is asking for ANY kind of confirmation, approval, or says it's "ready to" do something, that is NEEDS_INFO, not COMPLETE. The task is only COMPLETE when the actual work is done and delivered.

Respond with ONLY a JSON object in this exact format:
{"status": "complete" | "needs_info" | "failed", "reason": "brief explanation", "missingInfo": "what specific information or confirmation is needed (only if status is needs_info)"}`;
}
