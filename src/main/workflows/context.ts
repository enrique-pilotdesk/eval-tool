/**
 * Workflow Context Building Module
 *
 * Extracted from workflowRunner.ts - handles context summary and prompt building.
 */

import type {
  WorkflowContext,
  WorkflowStep,
  WorkflowVariable,
} from '../../shared/types';

/**
 * Builds a CONCISE summary of available context from previous steps.
 * Only includes extracted variables, not full outputs (to reduce token usage).
 */
export function buildAvailableContext(
  context: WorkflowContext,
  steps: WorkflowStep[]
): string | null {
  const contextParts: string[] = [];

  // Only add extracted variables (not full outputs - those are too verbose)
  for (const step of steps) {
    if (context.variables[step.id]) {
      const vars = context.variables[step.id];
      for (const [name, value] of Object.entries(vars)) {
        // Truncate long values to keep context manageable
        const truncatedValue = value.length > 500 ? value.substring(0, 500) + '...' : value;
        contextParts.push(`${step.name}.${name}: ${truncatedValue}`);
      }
    }
  }

  // Add any user inputs
  if (Object.keys(context.userInputs).length > 0) {
    for (const [, input] of Object.entries(context.userInputs)) {
      contextParts.push(`User input: ${input}`);
    }
  }

  if (contextParts.length === 0) {
    return null;
  }

  return contextParts.join('\n');
}

/**
 * Builds a workflow-aware prompt that includes automation instructions.
 * This reduces the need for multi-turn conversations by telling the agent upfront
 * how to handle missing information.
 */
export function buildWorkflowPrompt(
  taskPrompt: string,
  step: WorkflowStep,
  outputVariables: WorkflowVariable[]
): string {
  const parts: string[] = [];

  // Add automation preamble
  parts.push(`[AUTOMATED WORKFLOW - IMPORTANT INSTRUCTIONS]
You are executing step "${step.name}" in an automated workflow. Follow these rules:
1. Do NOT ask for confirmation or clarification - proceed autonomously
2. Do NOT ask "Would you like me to..." - just do it
3. If optional fields exist, SKIP them - only fill required fields
4. If you need to choose between options, pick the most reasonable one
5. Use sensible defaults for any missing values (e.g., standard pricing, dates 30 days from now)
6. Complete the task in a SINGLE response - do not wait for follow-up
[END INSTRUCTIONS]

TASK:`);

  // Add the actual task prompt
  parts.push(taskPrompt);

  // If there are output variables to extract, request structured output
  if (outputVariables && outputVariables.length > 0) {
    const varNames = outputVariables.map(v => v.name).join(', ');
    parts.push(`\n[OUTPUT FORMAT]
After completing the task, include a JSON block with these values for extraction:
\`\`\`json
{${outputVariables.map(v => `"${v.name}": "<value>"`).join(', ')}}
\`\`\`
Required variables: ${varNames}`);
  }

  return parts.join('\n');
}

/**
 * Builds a follow-up prompt for when the agent needs additional direction.
 */
export function buildFollowUpPrompt(missingInfo?: string): string {
  if (missingInfo) {
    return `Re: "${missingInfo}" - This is automated. Make autonomous decisions with sensible defaults. Complete the task now.`;
  }
  return 'Proceed autonomously. Complete the task now.';
}
