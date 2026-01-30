/**
 * Workflow Variable Resolution Module
 *
 * Extracted from workflowRunner.ts - handles variable resolution, extraction, and JSON path queries.
 * ~150 lines moved from the original 2,111 line file.
 */

import type {
  WorkflowContext,
  WorkflowStep,
  WorkflowVariable,
  StepRetryPolicy,
  StepRetryAttempt,
} from '../../shared/types';

/**
 * Resolves variable references in a template string using workflow context.
 *
 * Supported patterns:
 * - {{step[N].output}} - Full output by step index (truncated)
 * - {{step[N].variable_name}} - Variable by step index
 * - {{steps.step_name.output}} - Full output by step name (truncated)
 * - {{steps.step_name.variable_name}} - Variable by step name
 * - {{context.user_input}} - Most recent user input
 * - {{context.user_inputs.step_id}} - User input for specific step
 */
export function resolveVariables(
  template: string,
  context: WorkflowContext,
  steps: WorkflowStep[],
  retryPolicy?: StepRetryPolicy,
  retryHistory?: StepRetryAttempt[]
): string {
  let resolved = template;

  // Build step name to id mapping
  const stepNameToId = new Map<string, string>();
  const stepIndexToId = new Map<number, string>();
  steps.forEach((step, index) => {
    stepNameToId.set(step.name.toLowerCase().replace(/\s+/g, '_'), step.id);
    stepIndexToId.set(index, step.id);
  });

  // Replace {{step[N].output}} - full output by index (truncated to reduce tokens)
  resolved = resolved.replace(/\{\{step\[(\d+)\]\.output\}\}/g, (_, indexStr) => {
    const index = parseInt(indexStr, 10);
    const stepId = stepIndexToId.get(index);
    if (stepId && context.outputs[stepId]) {
      const output = context.outputs[stepId];
      // Truncate long outputs to prevent token explosion
      if (output.length > 2000) {
        return output.substring(0, 2000) + '\n...[truncated for brevity]';
      }
      return output;
    }
    return `[Step ${index} output not available]`;
  });

  // Replace {{step[N].variable_name}} - variable by index
  resolved = resolved.replace(/\{\{step\[(\d+)\]\.(\w+)\}\}/g, (_, indexStr, varName) => {
    const index = parseInt(indexStr, 10);
    const stepId = stepIndexToId.get(index);
    if (stepId && context.variables[stepId]?.[varName]) {
      return context.variables[stepId][varName];
    }
    if (varName === 'output' && stepId && context.outputs[stepId]) {
      return context.outputs[stepId];
    }
    return `[Step ${index} ${varName} not available]`;
  });

  // Replace {{steps.step_name.output}} - full output by name (truncated to reduce tokens)
  resolved = resolved.replace(/\{\{steps\.([^.]+)\.output\}\}/g, (_, stepName) => {
    const normalizedName = stepName.toLowerCase().replace(/\s+/g, '_');
    const stepId = stepNameToId.get(normalizedName);
    if (stepId && context.outputs[stepId]) {
      const output = context.outputs[stepId];
      // Truncate long outputs to prevent token explosion
      if (output.length > 2000) {
        return output.substring(0, 2000) + '\n...[truncated for brevity]';
      }
      return output;
    }
    return `[Step "${stepName}" output not available]`;
  });

  // Replace {{steps.step_name.variable_name}} - variable by name
  resolved = resolved.replace(/\{\{steps\.([^.]+)\.(\w+)\}\}/g, (_, stepName, varName) => {
    const normalizedName = stepName.toLowerCase().replace(/\s+/g, '_');
    const stepId = stepNameToId.get(normalizedName);
    if (stepId && context.variables[stepId]?.[varName]) {
      return context.variables[stepId][varName];
    }
    return `[Step "${stepName}" ${varName} not available]`;
  });

  // Replace {{context.user_input}} - user input from pause-and-prompt
  resolved = resolved.replace(/\{\{context\.user_input\}\}/g, () => {
    const inputs = Object.values(context.userInputs);
    return inputs[inputs.length - 1] || '[No user input provided]';
  });

  // Replace {{context.user_inputs.step_id}} - specific user input
  resolved = resolved.replace(/\{\{context\.user_inputs\.([^}]+)\}\}/g, (_, stepId) => {
    return context.userInputs[stepId] || `[No user input for step ${stepId}]`;
  });

  // Add retry context if in auto-retry mode
  if (retryPolicy?.mode === 'auto-retry-with-context' && retryHistory && retryHistory.length > 0) {
    const lastAttempt = retryHistory[retryHistory.length - 1];
    let retryContext = `\n\n[RETRY CONTEXT: Previous attempt failed with error: ${lastAttempt.error}`;
    if (lastAttempt.output) {
      retryContext += `. Previous output was: ${lastAttempt.output.substring(0, 500)}`;
    }
    retryContext += '. Please try again with a different approach.]';

    if (retryPolicy.retryPromptTemplate) {
      resolved = retryPolicy.retryPromptTemplate
        .replace('{{original_prompt}}', resolved)
        .replace('{{error}}', lastAttempt.error || 'Unknown error')
        .replace('{{previous_output}}', lastAttempt.output || '');
    } else {
      resolved += retryContext;
    }
  }

  return resolved;
}

/**
 * Extracts variables from step output using configured extraction methods.
 */
export function extractVariables(
  output: string,
  variables: WorkflowVariable[]
): Record<string, string> {
  const extracted: Record<string, string> = {};

  // First, try to find and parse a JSON block in the output
  const jsonBlockMatch = output.match(/```json\s*([\s\S]*?)\s*```/);
  let parsedJson: Record<string, unknown> | null = null;

  if (jsonBlockMatch) {
    try {
      parsedJson = JSON.parse(jsonBlockMatch[1]);
    } catch {
      // JSON parsing failed, continue with other methods
    }
  }

  // If no JSON block, try to find inline JSON object
  if (!parsedJson) {
    const inlineJsonMatch = output.match(/\{[^{}]*(?:"[^"]*"[^{}]*)*\}/);
    if (inlineJsonMatch) {
      try {
        parsedJson = JSON.parse(inlineJsonMatch[0]);
      } catch {
        // JSON parsing failed
      }
    }
  }

  for (const variable of variables) {
    try {
      // First check if we already have this variable from parsed JSON
      if (parsedJson && variable.name in parsedJson) {
        const value = parsedJson[variable.name];
        extracted[variable.name] = typeof value === 'string' ? value : JSON.stringify(value);
        continue;
      }

      switch (variable.extractionMethod) {
        case 'full_output':
          // For full_output, try to extract just the essential content
          if (!(variable.name in extracted)) {
            // Try to get a cleaner output by removing the JSON block
            let cleanOutput = output;
            if (jsonBlockMatch) {
              cleanOutput = output.replace(/```json\s*[\s\S]*?\s*```/, '').trim();
            }
            // Also remove the automation instructions echo if present
            cleanOutput = cleanOutput.replace(/\[AUTOMATED WORKFLOW[\s\S]*?\[END INSTRUCTIONS\]/g, '').trim();
            extracted[variable.name] = cleanOutput || output;
          }
          break;

        case 'json_path':
          if (variable.extractionPattern) {
            const jsonObj = parsedJson || JSON.parse(output);
            const value = getJsonPath(jsonObj, variable.extractionPattern);
            if (value !== undefined) {
              extracted[variable.name] = typeof value === 'string' ? value : JSON.stringify(value);
            }
          }
          break;

        case 'regex':
          if (variable.extractionPattern) {
            const regex = new RegExp(variable.extractionPattern);
            const match = output.match(regex);
            if (match) {
              extracted[variable.name] = match[1] || match[0];
            }
          }
          break;
      }
    } catch {
      // Extraction failed, skip this variable
    }
  }

  return extracted;
}

/**
 * Gets a value from an object using a JSON path notation.
 * Supports dot notation and array indices: "items[0].name"
 */
export function getJsonPath(obj: unknown, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;

  for (const part of parts) {
    if (current === null || current === undefined) {
      return undefined;
    }

    // Handle array notation like items[0]
    const arrayMatch = part.match(/^(\w+)\[(\d+)\]$/);
    if (arrayMatch) {
      const [, prop, indexStr] = arrayMatch;
      current = (current as Record<string, unknown>)[prop];
      if (Array.isArray(current)) {
        current = current[parseInt(indexStr, 10)];
      } else {
        return undefined;
      }
    } else {
      current = (current as Record<string, unknown>)[part];
    }
  }

  return current;
}
