import https from 'node:https';
import { storage } from './storage';
import { mcpClientManager } from './mcpClient';
import type {
  Agent,
  Workflow,
  WorkflowExecution,
  WorkflowExecutionRun,
  WorkflowStep,
  WorkflowStepResult,
  WorkflowContext,
  WorkflowProgress,
  WorkflowVariable,
  StepRetryAttempt,
  StepRetryPolicy,
  Settings,
  McpServer,
  McpToolDefinition,
  ToolCall,
  TokenUsage,
  Judge,
  JudgeResult,
} from '../shared/types';

type ProgressCallback = (progress: WorkflowProgress) => void;

interface RunOptions {
  startFromStep?: number;
}

class WorkflowRunner {
  private runningExecutions: Map<string, AbortController> = new Map();
  private pausedExecutions: Map<string, { resolve: (input: string | null) => void }> = new Map();

  async run(
    executionId: string,
    onProgress: ProgressCallback,
    options: RunOptions = {}
  ): Promise<void> {
    const { startFromStep = 0 } = options;
    const abortController = new AbortController();
    this.runningExecutions.set(executionId, abortController);

    try {
      // Load execution
      const execution = await storage.read<WorkflowExecution>('workflowExecutions', executionId);
      if (!execution) {
        throw new Error('Workflow execution not found');
      }

      // Load workflow
      const workflow = await storage.read<Workflow>('workflows', execution.workflowId);
      if (!workflow) {
        throw new Error('Workflow not found');
      }

      // Load settings
      const settings = await storage.getSettings();

      // Load default agent for the workflow
      const defaultAgent = await storage.read<Agent>('agents', workflow.decompositionAgentId);
      if (!defaultAgent) {
        throw new Error('Default agent not found');
      }

      // Load and connect to MCP servers for default agent
      const mcpServers = await this.loadMcpServers(defaultAgent);

      // Save previous run to history if there was one
      if (startFromStep === 0 && execution.stepResults.length > 0 && execution.status === 'completed') {
        const previousRun: WorkflowExecutionRun = {
          id: crypto.randomUUID(),
          stepResults: execution.stepResults,
          context: execution.context,
          finalOutput: execution.finalOutput,
          judgeResult: execution.judgeResult,
          startedAt: execution.startedAt || execution.createdAt,
          completedAt: execution.completedAt || new Date().toISOString(),
        };
        execution.runs = [...(execution.runs || []), previousRun];
      }

      // Initialize or reset execution state
      if (startFromStep === 0) {
        execution.status = 'running';
        execution.currentStepIndex = 0;
        execution.stepResults = workflow.steps.map((step) => ({
          stepId: step.id,
          stepName: step.name,
          status: 'pending',
          resolvedPrompt: '',
          output: '',
          extractedVariables: {},
          attemptNumber: 0,
          latencyMs: 0,
        }));
        execution.context = {
          variables: {},
          outputs: {},
          userInputs: {},
        };
        execution.finalOutput = undefined;
        execution.judgeResult = undefined;
        execution.startedAt = new Date().toISOString();
        execution.completedAt = undefined;
      } else {
        execution.status = 'running';
        execution.currentStepIndex = startFromStep;
      }

      await storage.write('workflowExecutions', execution);

      // Execute steps sequentially
      for (let i = startFromStep; i < workflow.steps.length; i++) {
        if (abortController.signal.aborted) {
          execution.status = 'failed';
          await storage.write('workflowExecutions', execution);
          return;
        }

        execution.currentStepIndex = i;
        const step = workflow.steps[i];
        const stepResult = execution.stepResults[i];

        // Get the agent for this step (step override or default)
        let stepAgent = defaultAgent;
        let stepMcpServers = mcpServers;
        if (step.agentId) {
          const overrideAgent = await storage.read<Agent>('agents', step.agentId);
          if (overrideAgent) {
            stepAgent = overrideAgent;
            stepMcpServers = await this.loadMcpServers(overrideAgent);
          }
        }

        // Execute step with retry logic
        const success = await this.executeStepWithRetry(
          step,
          stepResult,
          execution,
          workflow,
          stepAgent,
          settings,
          stepMcpServers,
          abortController,
          onProgress
        );

        if (!success) {
          // Step failed and couldn't be recovered
          // Note: executeStepWithRetry may have changed status to 'paused'
          if ((execution.status as string) === 'paused') {
            // Waiting for user input - exit the loop
            await storage.write('workflowExecutions', execution);
            return;
          }
          // Failed permanently
          execution.status = 'failed';
          await storage.write('workflowExecutions', execution);
          onProgress(this.buildProgress(execution, workflow));
          return;
        }

        // Update context with step output
        execution.context.outputs[step.id] = stepResult.output;
        if (Object.keys(stepResult.extractedVariables).length > 0) {
          execution.context.variables[step.id] = stepResult.extractedVariables;
        }

        await storage.write('workflowExecutions', execution);
        onProgress(this.buildProgress(execution, workflow));
      }

      // All steps completed - set final output
      const lastStep = workflow.steps[workflow.steps.length - 1];
      execution.finalOutput = execution.context.outputs[lastStep.id] || '';

      // Run judge if configured
      if (workflow.judgeId) {
        const judge = await storage.read<Judge>('judges', workflow.judgeId);
        if (judge) {
          try {
            const judgeResult = await this.runJudge(judge, workflow, execution, settings);
            execution.judgeResult = judgeResult;
          } catch (error) {
            console.error('Judge error:', error);
          }
        }
      }

      execution.status = 'completed';
      execution.completedAt = new Date().toISOString();
      await storage.write('workflowExecutions', execution);

      onProgress(this.buildProgress(execution, workflow));
    } catch (error) {
      onProgress({
        executionId,
        status: 'failed',
        currentStepIndex: 0,
        totalSteps: 0,
        currentStepName: '',
        stepResults: [],
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      this.runningExecutions.delete(executionId);
      await mcpClientManager.disconnectAll();
    }
  }

  stop(executionId: string): void {
    const controller = this.runningExecutions.get(executionId);
    if (controller) {
      controller.abort();
    }
    // Also resolve any pending pause
    const pausePromise = this.pausedExecutions.get(executionId);
    if (pausePromise) {
      pausePromise.resolve(null);
      this.pausedExecutions.delete(executionId);
    }
  }

  async resumeWithInput(
    executionId: string,
    userInput: string,
    onProgress: ProgressCallback
  ): Promise<void> {
    // Load execution to get current state
    const execution = await storage.read<WorkflowExecution>('workflowExecutions', executionId);
    if (!execution || execution.status !== 'paused') {
      throw new Error('Execution not found or not paused');
    }

    // Store the user input in context
    const currentStepResult = execution.stepResults[execution.currentStepIndex];
    execution.context.userInputs[currentStepResult.stepId] = userInput;
    execution.status = 'running';
    await storage.write('workflowExecutions', execution);

    // Resume execution from current step
    await this.run(executionId, onProgress, { startFromStep: execution.currentStepIndex });
  }

  async skipPausedStep(
    executionId: string,
    onProgress: ProgressCallback
  ): Promise<void> {
    const execution = await storage.read<WorkflowExecution>('workflowExecutions', executionId);
    if (!execution || execution.status !== 'paused') {
      throw new Error('Execution not found or not paused');
    }

    // Mark current step as skipped
    const currentStepResult = execution.stepResults[execution.currentStepIndex];
    currentStepResult.status = 'skipped';
    execution.status = 'running';
    await storage.write('workflowExecutions', execution);

    // Resume from next step
    const nextStepIndex = execution.currentStepIndex + 1;
    const workflow = await storage.read<Workflow>('workflows', execution.workflowId);
    if (workflow && nextStepIndex < workflow.steps.length) {
      await this.run(executionId, onProgress, { startFromStep: nextStepIndex });
    } else {
      // No more steps - mark as completed
      execution.status = 'completed';
      execution.completedAt = new Date().toISOString();
      await storage.write('workflowExecutions', execution);
      if (workflow) {
        onProgress(this.buildProgress(execution, workflow));
      }
    }
  }

  private async executeStepWithRetry(
    step: WorkflowStep,
    stepResult: WorkflowStepResult,
    execution: WorkflowExecution,
    workflow: Workflow,
    agent: Agent,
    settings: Settings,
    mcpServers: McpServer[],
    abortController: AbortController,
    onProgress: ProgressCallback
  ): Promise<boolean> {
    const maxAttempts = (step.retryPolicy.maxRetries || 0) + 1;
    stepResult.retryHistory = [];

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (abortController.signal.aborted) {
        return false;
      }

      stepResult.status = 'running';
      stepResult.attemptNumber = attempt;
      await storage.write('workflowExecutions', execution);
      onProgress(this.buildProgress(execution, workflow));

      try {
        // Resolve variable references in the prompt
        const resolvedPrompt = this.resolveVariables(
          step.prompt,
          execution.context,
          workflow.steps,
          step.retryPolicy,
          stepResult.retryHistory
        );

        // Build the enhanced workflow prompt with automation instructions
        const workflowPrompt = this.buildWorkflowPrompt(
          resolvedPrompt,
          step,
          step.outputVariables || []
        );
        stepResult.resolvedPrompt = resolvedPrompt; // Store the original for display

        // Execute the step with multi-turn support for when LLM asks for more info
        const startTime = Date.now();
        const result = await this.executeStepWithContinuation(
          workflowPrompt,
          agent,
          settings,
          mcpServers,
          execution.context,
          workflow.steps,
          (content, role) => {
            // Emit streaming progress
            onProgress({
              ...this.buildProgress(execution, workflow),
              streamingContent: content,
              streamingRole: role,
            });
          }
        );
        stepResult.latencyMs = Date.now() - startTime;
        stepResult.output = result.output;
        stepResult.toolCalls = result.toolCalls;
        stepResult.tokenUsage = result.tokenUsage;
        stepResult.conversationHistory = result.conversationHistory;

        // Check if step execution returned an error (e.g., evaluation failed, empty output)
        // We save the partial results above BEFORE checking the error so they're preserved
        if (result.error) {
          throw new Error(result.error);
        }

        // If we had to make multiple continuation attempts, note it but don't fail
        // The LLM evaluation inside executeStepWithContinuation already determined
        // the final output is the best we can do with available context
        if (result.continuationAttempts > 0) {
          console.log(`Step required ${result.continuationAttempts} continuation(s) to complete`);
        }

        // Extract variables
        stepResult.extractedVariables = this.extractVariables(result.output, step.outputVariables || []);

        stepResult.status = 'completed';
        stepResult.error = undefined;
        return true;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';

        // Record retry attempt
        stepResult.retryHistory.push({
          attemptNumber: attempt,
          output: stepResult.output,
          error: errorMessage,
          timestamp: new Date().toISOString(),
        });

        // Handle based on retry policy
        if (attempt < maxAttempts && step.retryPolicy.mode === 'auto-retry-with-context') {
          // Will retry automatically
          continue;
        }

        if (step.retryPolicy.mode === 'pause-and-prompt') {
          // Pause for user input
          stepResult.status = 'paused';
          stepResult.error = errorMessage;
          execution.status = 'paused';
          await storage.write('workflowExecutions', execution);

          onProgress({
            ...this.buildProgress(execution, workflow),
            pauseReason: `Step "${step.name}" failed: ${errorMessage}`,
            pauseContext: {
              stepId: step.id,
              error: errorMessage,
              previousAttempts: stepResult.retryHistory,
            },
          });
          return false;
        }

        if (step.retryPolicy.mode === 'skip') {
          stepResult.status = 'skipped';
          stepResult.error = errorMessage;
          return true; // Continue to next step
        }

        // fail-fast or exhausted retries
        stepResult.status = 'failed';
        stepResult.error = errorMessage;
        return false;
      }
    }

    return false;
  }

  /**
   * Executes a step with multi-turn conversation support.
   * Uses LLM evaluation to detect when the assistant needs more information,
   * and continues the conversation with available context.
   */
  private async executeStepWithContinuation(
    prompt: string,
    agent: Agent,
    settings: Settings,
    mcpServers: McpServer[],
    context: WorkflowContext,
    steps: WorkflowStep[],
    onStream?: (content: string, role: 'user' | 'assistant') => void
  ): Promise<{ output: string; toolCalls?: ToolCall[]; tokenUsage?: TokenUsage; continuationAttempts: number; conversationHistory: Array<{ role: 'user' | 'assistant'; content: string; timestamp: string }>; error?: string }> {
    const allToolCalls: ToolCall[] = [];
    const tools = this.buildToolDefinitions(mcpServers);
    const serverMap = new Map(mcpServers.map((s) => [s.id, s]));
    const apiKey = agent.provider === 'anthropic'
      ? settings.apiKeys.anthropic || ''
      : settings.apiKeys.openai || '';

    // Build conversation history for multi-turn with timestamps
    const conversationHistory: Array<{ role: 'user' | 'assistant'; content: string; timestamp: string }> = [];
    const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    let continuationAttempts = 0;
    const maxContinuations = 2; // Reduced since we give better upfront instructions

    // Initial prompt
    conversationHistory.push({ role: 'user', content: prompt, timestamp: new Date().toISOString() });

    while (continuationAttempts < maxContinuations) {
      // Stream the user prompt first
      if (onStream && conversationHistory.length > 0) {
        const lastUserMsg = conversationHistory[conversationHistory.length - 1];
        if (lastUserMsg.role === 'user') {
          onStream(lastUserMsg.content, 'user');
        }
      }

      // Execute with current conversation
      const result = await this.executeConversationTurn(
        agent,
        conversationHistory,
        settings,
        tools,
        serverMap,
        allToolCalls,
        onStream
      );

      if (result.tokenUsage) {
        totalTokenUsage.inputTokens += result.tokenUsage.inputTokens;
        totalTokenUsage.outputTokens += result.tokenUsage.outputTokens;
      }

      // Use LLM to evaluate if the step completed successfully
      const evaluation = await this.evaluateStepOutput(
        result.output,
        prompt,
        apiKey,
        agent.provider as 'anthropic' | 'openai'
      );

      // Add assistant response to history
      conversationHistory.push({ role: 'assistant', content: result.output, timestamp: new Date().toISOString() });

      // Check if evaluation itself failed (API error, etc.)
      if (evaluation.evaluationError) {
        // Throw error to trigger retry logic
        throw new Error(`Step evaluation failed: ${evaluation.evaluationError}`);
      }

      if (evaluation.status === 'complete') {
        // Task completed successfully
        return {
          output: result.output,
          toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
          tokenUsage: totalTokenUsage,
          continuationAttempts,
          conversationHistory,
        };
      }

      if (evaluation.status === 'failed') {
        // Task explicitly failed - return with error to trigger retry logic
        const errorMsg = evaluation.reason || 'Step evaluation determined task failed';
        return {
          output: result.output,
          toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
          tokenUsage: totalTokenUsage,
          continuationAttempts,
          conversationHistory,
          error: errorMsg,
        };
      }

      // Status is 'needs_info' - try to continue the conversation
      continuationAttempts++;

      // Build a short follow-up since we already gave detailed instructions upfront
      let followUp = '';

      if (evaluation.missingInfo) {
        // The agent is asking for information or confirmation - give a short directive
        followUp = `Re: "${evaluation.missingInfo}" - This is automated. Make autonomous decisions with sensible defaults. Complete the task now.`;
      } else {
        // Generic needs_info - likely asking for confirmation
        followUp = 'Proceed autonomously. Complete the task now.';
      }

      conversationHistory.push({ role: 'user', content: followUp, timestamp: new Date().toISOString() });
    }

    // Max continuations reached, do one final attempt
    // Stream the last user message
    if (onStream && conversationHistory.length > 0) {
      const lastUserMsg = conversationHistory[conversationHistory.length - 1];
      if (lastUserMsg.role === 'user') {
        onStream(lastUserMsg.content, 'user');
      }
    }

    const lastResult = await this.executeConversationTurn(
      agent,
      conversationHistory,
      settings,
      tools,
      serverMap,
      allToolCalls,
      onStream
    );

    if (lastResult.tokenUsage) {
      totalTokenUsage.inputTokens += lastResult.tokenUsage.inputTokens;
      totalTokenUsage.outputTokens += lastResult.tokenUsage.outputTokens;
    }

    // Add final assistant response
    conversationHistory.push({ role: 'assistant', content: lastResult.output, timestamp: new Date().toISOString() });

    // Check if final output is empty - this indicates failure
    if (!lastResult.output || lastResult.output.trim().length === 0) {
      return {
        output: lastResult.output,
        toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
        tokenUsage: totalTokenUsage,
        continuationAttempts,
        conversationHistory,
        error: 'Step failed: No response generated after maximum continuation attempts',
      };
    }

    return {
      output: lastResult.output,
      toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
      tokenUsage: totalTokenUsage,
      continuationAttempts,
      conversationHistory,
    };
  }

  /**
   * Builds a CONCISE summary of available context from previous steps.
   * Only includes extracted variables, not full outputs (to reduce token usage).
   */
  private buildAvailableContext(context: WorkflowContext, steps: WorkflowStep[]): string | null {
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
  private buildWorkflowPrompt(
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
   * Executes a single conversation turn
   */
  private async executeConversationTurn(
    agent: Agent,
    history: Array<{ role: 'user' | 'assistant'; content: string; timestamp?: string }>,
    settings: Settings,
    tools: { serverId: string; tool: McpToolDefinition }[],
    serverMap: Map<string, McpServer>,
    toolCallsTracker: ToolCall[],
    onStream?: (content: string, role: 'user' | 'assistant') => void
  ): Promise<{ output: string; tokenUsage?: TokenUsage }> {
    if (agent.provider === 'anthropic') {
      return this.callAnthropicConversation(agent, history, settings.apiKeys.anthropic || '', tools, serverMap, toolCallsTracker, onStream);
    } else if (agent.provider === 'openai') {
      return this.callOpenAIConversation(agent, history, settings.apiKeys.openai || '', tools, serverMap, toolCallsTracker, onStream);
    } else {
      throw new Error(`Unsupported provider: ${agent.provider}`);
    }
  }

  /**
   * Calls Anthropic API with conversation history and tool support
   */
  private async callAnthropicConversation(
    agent: Agent,
    history: Array<{ role: 'user' | 'assistant'; content: string; timestamp?: string }>,
    apiKey: string,
    tools: { serverId: string; tool: McpToolDefinition }[],
    serverMap: Map<string, McpServer>,
    toolCallsTracker: ToolCall[],
    onStream?: (content: string, role: 'user' | 'assistant') => void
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

    // Convert history to Anthropic format
    const messages: Array<{ role: string; content: unknown }> = history.map(msg => ({
      role: msg.role,
      content: msg.content,
    }));

    const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    let finalOutput = '';
    const maxIterations = 10;

    // Track consecutive failures of the same tool to detect retry loops
    let lastFailedTool: string | null = null;
    let consecutiveFailures = 0;
    const maxConsecutiveFailures = 3;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const response = await this.callAnthropicRaw(agent, messages, anthropicTools, apiKey);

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
        // Stream the assistant response in real-time
        if (onStream) {
          onStream(finalOutput, 'assistant');
        }
      }

      if (toolUseBlocks.length === 0 || response.stopReason === 'end_turn') {
        break;
      }

      messages.push({ role: 'assistant', content: response.content });

      const toolResults: Array<{ type: 'tool_result'; tool_use_id: string; content: string }> = [];
      let shouldBreakDueToRepeatedFailures = false;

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

        if (serverId) {
          const result = await mcpClientManager.callTool(
            serverId,
            toolName,
            toolUse.input as Record<string, unknown>
          );
          toolCall.output = result.output;
          toolCall.error = result.error;
          toolCall.durationMs = result.durationMs;

          // Track consecutive failures of the same tool
          if (result.error) {
            if (lastFailedTool === toolName) {
              consecutiveFailures++;
            } else {
              lastFailedTool = toolName;
              consecutiveFailures = 1;
            }
          } else {
            lastFailedTool = null;
            consecutiveFailures = 0;
          }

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

        toolCallsTracker.push(toolCall);

        // Check if we should stop due to repeated failures
        if (consecutiveFailures >= maxConsecutiveFailures) {
          shouldBreakDueToRepeatedFailures = true;
          finalOutput = `Tool "${lastFailedTool}" failed ${consecutiveFailures} consecutive times. Stopping to prevent infinite retry loop. Last error: ${toolCall.error}`;
          break;
        }
      }

      messages.push({ role: 'user', content: toolResults });

      if (shouldBreakDueToRepeatedFailures) {
        break;
      }
    }

    return { output: finalOutput, tokenUsage: totalTokenUsage };
  }

  /**
   * Calls OpenAI API with conversation history and tool support
   */
  private async callOpenAIConversation(
    agent: Agent,
    history: Array<{ role: 'user' | 'assistant'; content: string; timestamp?: string }>,
    apiKey: string,
    tools: { serverId: string; tool: McpToolDefinition }[],
    serverMap: Map<string, McpServer>,
    toolCallsTracker: ToolCall[],
    onStream?: (content: string, role: 'user' | 'assistant') => void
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

    // Convert history to OpenAI format
    const messages: Array<{ role: string; content?: string | null; tool_calls?: unknown[]; tool_call_id?: string }> = [];
    if (agent.systemPrompt) {
      messages.push({ role: 'system', content: agent.systemPrompt });
    }
    for (const msg of history) {
      messages.push({ role: msg.role, content: msg.content });
    }

    const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    let finalOutput = '';
    const maxIterations = 10;

    // Track consecutive failures of the same tool to detect retry loops
    let lastFailedTool: string | null = null;
    let consecutiveFailures = 0;
    const maxConsecutiveFailures = 3;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const response = await this.callOpenAIRaw(agent, messages, openaiTools, apiKey);

      if (response.tokenUsage) {
        totalTokenUsage.inputTokens += response.tokenUsage.inputTokens;
        totalTokenUsage.outputTokens += response.tokenUsage.outputTokens;
      }

      const assistantMessage = response.message;

      if (assistantMessage.content) {
        finalOutput = assistantMessage.content;
        // Stream the assistant response in real-time
        if (onStream) {
          onStream(finalOutput, 'assistant');
        }
      }

      if (!assistantMessage.tool_calls || assistantMessage.tool_calls.length === 0) {
        break;
      }

      messages.push({ role: 'assistant', ...assistantMessage });

      let shouldBreakDueToRepeatedFailures = false;

      for (const toolCall of assistantMessage.tool_calls) {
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

        let resultContent = '';

        if (serverId) {
          const result = await mcpClientManager.callTool(serverId, toolCall.function.name, args);
          trackedCall.output = result.output;
          trackedCall.error = result.error;
          trackedCall.durationMs = result.durationMs;
          resultContent = result.error || result.output;

          // Track consecutive failures of the same tool
          if (result.error) {
            if (lastFailedTool === toolCall.function.name) {
              consecutiveFailures++;
            } else {
              lastFailedTool = toolCall.function.name;
              consecutiveFailures = 1;
            }
          } else {
            lastFailedTool = null;
            consecutiveFailures = 0;
          }
        } else {
          trackedCall.error = 'Server not found';
          resultContent = 'Error: Server not found';
        }

        toolCallsTracker.push(trackedCall);

        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: resultContent,
        });

        // Check if we should stop due to repeated failures
        if (consecutiveFailures >= maxConsecutiveFailures) {
          shouldBreakDueToRepeatedFailures = true;
          finalOutput = `Tool "${lastFailedTool}" failed ${consecutiveFailures} consecutive times. Stopping to prevent infinite retry loop. Last error: ${trackedCall.error}`;
          break;
        }
      }

      if (shouldBreakDueToRepeatedFailures) {
        break;
      }
    }

    return { output: finalOutput, tokenUsage: totalTokenUsage };
  }

  private async executeStep(
    prompt: string,
    agent: Agent,
    settings: Settings,
    mcpServers: McpServer[]
  ): Promise<{ output: string; toolCalls?: ToolCall[]; tokenUsage?: TokenUsage }> {
    const toolCalls: ToolCall[] = [];
    const tools = this.buildToolDefinitions(mcpServers);
    const serverMap = new Map(mcpServers.map((s) => [s.id, s]));

    if (agent.provider === 'anthropic') {
      const result = await this.callAnthropicWithTools(
        agent,
        prompt,
        settings.apiKeys.anthropic || '',
        tools,
        serverMap,
        toolCalls
      );
      return {
        output: result.output,
        tokenUsage: result.tokenUsage,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      };
    } else if (agent.provider === 'openai') {
      const result = await this.callOpenAIWithTools(
        agent,
        prompt,
        settings.apiKeys.openai || '',
        tools,
        serverMap,
        toolCalls
      );
      return {
        output: result.output,
        tokenUsage: result.tokenUsage,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      };
    } else {
      throw new Error(`Unsupported provider: ${agent.provider}`);
    }
  }

  /**
   * Uses an LLM to evaluate if a step's output indicates completion, failure, or need for more information.
   * Returns: { status: 'complete' | 'failed' | 'needs_info', reason?: string, missingInfo?: string }
   */
  private async evaluateStepOutput(
    output: string,
    originalPrompt: string,
    apiKey: string,
    provider: 'anthropic' | 'openai'
  ): Promise<{
    status: 'complete' | 'failed' | 'needs_info';
    reason?: string;
    missingInfo?: string;
    evaluationError?: string;
  }> {
    if (!output || output.trim().length === 0) {
      return { status: 'failed', reason: 'Empty response' };
    }

    const evaluationPrompt = `You are evaluating whether an AI assistant successfully completed a task.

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

    try {
      let response: string;
      if (provider === 'anthropic') {
        response = await this.callAnthropicSimple(evaluationPrompt, apiKey);
      } else {
        response = await this.callOpenAISimple(evaluationPrompt, apiKey);
      }

      // Parse JSON from response
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return {
          status: parsed.status === 'needs_info' ? 'needs_info' :
                  parsed.status === 'failed' ? 'failed' : 'complete',
          reason: parsed.reason,
          missingInfo: parsed.missingInfo,
        };
      }
      // No valid JSON found in response
      return { status: 'complete', reason: 'Could not parse evaluation response' };
    } catch (error) {
      console.error('Failed to evaluate step output:', error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      return {
        status: 'failed',
        reason: 'Evaluation failed',
        evaluationError: errorMessage,
      };
    }
  }

  /**
   * Simple Anthropic call for evaluation (no tools, just text)
   */
  private callAnthropicSimple(prompt: string, apiKey: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const postData = JSON.stringify({
        model: 'claude-3-5-haiku-20241022',
        max_tokens: 500,
        messages: [{ role: 'user', content: prompt }],
      });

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
          let data = '';
          res.on('data', (chunk) => { data += chunk; });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (res.statusCode === 200) {
                const text = parsed.content?.find((c: { type: string }) => c.type === 'text')?.text || '';
                resolve(text);
              } else {
                reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
              }
            } catch {
              reject(new Error('Failed to parse response'));
            }
          });
        }
      );
      req.on('error', reject);
      req.write(postData);
      req.end();
    });
  }

  /**
   * Simple OpenAI call for evaluation (no tools, just text)
   */
  private callOpenAISimple(prompt: string, apiKey: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const postData = JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 500,
      });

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
          let data = '';
          res.on('data', (chunk) => { data += chunk; });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (res.statusCode === 200) {
                resolve(parsed.choices?.[0]?.message?.content || '');
              } else {
                reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
              }
            } catch {
              reject(new Error('Failed to parse response'));
            }
          });
        }
      );
      req.on('error', reject);
      req.write(postData);
      req.end();
    });
  }

  /**
   * Simple pattern-based check as fallback (fast, no API call)
   */
  private detectIncompleteOutput(output: string): string | null {
    if (!output || output.trim().length === 0) {
      return 'Empty response';
    }

    // Quick pattern check for obvious cases
    const needsInfoPatterns = [
      /please provide/i,
      /i need (more )?(information|details|to know)/i,
      /could you (please )?(provide|clarify|specify)/i,
      /i don'?t have (enough |the )?(information|data|access)/i,
      /\[.*not available\]/i,
    ];

    for (const pattern of needsInfoPatterns) {
      if (pattern.test(output)) {
        return 'May need more information';
      }
    }

    return null;
  }

  resolveVariables(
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
        // Keep first 2000 chars which should contain the essential info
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
      // Find the most recent user input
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

  extractVariables(output: string, variables: WorkflowVariable[]): Record<string, string> {
    const extracted: Record<string, string> = {};

    // First, try to find and parse a JSON block in the output
    // This handles the structured output format we requested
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
            // Skip if we already have a JSON-extracted value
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
              // Try parsed JSON first, then try parsing the full output
              const jsonObj = parsedJson || JSON.parse(output);
              const value = this.getJsonPath(jsonObj, variable.extractionPattern);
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

  private getJsonPath(obj: unknown, path: string): unknown {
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

  private buildProgress(execution: WorkflowExecution, workflow: Workflow): WorkflowProgress {
    return {
      executionId: execution.id,
      status: execution.status as 'running' | 'paused' | 'completed' | 'failed',
      currentStepIndex: execution.currentStepIndex,
      totalSteps: workflow.steps.length,
      currentStepName: workflow.steps[execution.currentStepIndex]?.name || '',
      stepResults: execution.stepResults,
    };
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

  private buildToolDefinitions(mcpServers: McpServer[]): { serverId: string; tool: McpToolDefinition }[] {
    const tools: { serverId: string; tool: McpToolDefinition }[] = [];
    for (const server of mcpServers) {
      for (const tool of server.availableTools) {
        tools.push({ serverId: server.id, tool });
      }
    }
    return tools;
  }

  private async callAnthropicWithTools(
    agent: Agent,
    input: string,
    apiKey: string,
    tools: { serverId: string; tool: McpToolDefinition }[],
    serverMap: Map<string, McpServer>,
    toolCallsTracker: ToolCall[]
  ): Promise<{ output: string; tokenUsage?: TokenUsage }> {
    if (!apiKey) {
      throw new Error('Anthropic API key not configured');
    }

    // Build Anthropic tool definitions
    const anthropicTools = tools.map(({ tool }) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));

    // Create a map from tool name to server ID
    const toolToServer = new Map<string, string>();
    for (const { serverId, tool } of tools) {
      toolToServer.set(tool.name, serverId);
    }

    const messages: Array<{ role: string; content: unknown }> = [
      { role: 'user', content: input },
    ];

    const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    let finalOutput = '';
    const maxIterations = 10;

    // Track consecutive failures of the same tool to detect retry loops
    let lastFailedTool: string | null = null;
    let consecutiveFailures = 0;
    const maxConsecutiveFailures = 3;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const response = await this.callAnthropicRaw(agent, messages, anthropicTools, apiKey);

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
      let shouldBreakDueToRepeatedFailures = false;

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

        if (serverId) {
          const result = await mcpClientManager.callTool(
            serverId,
            toolName,
            toolUse.input as Record<string, unknown>
          );
          toolCall.output = result.output;
          toolCall.error = result.error;
          toolCall.durationMs = result.durationMs;

          // Track consecutive failures of the same tool
          if (result.error) {
            if (lastFailedTool === toolName) {
              consecutiveFailures++;
            } else {
              lastFailedTool = toolName;
              consecutiveFailures = 1;
            }
          } else {
            lastFailedTool = null;
            consecutiveFailures = 0;
          }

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

        toolCallsTracker.push(toolCall);

        // Check if we should stop due to repeated failures
        if (consecutiveFailures >= maxConsecutiveFailures) {
          shouldBreakDueToRepeatedFailures = true;
          finalOutput = `Tool "${lastFailedTool}" failed ${consecutiveFailures} consecutive times. Stopping to prevent infinite retry loop. Last error: ${toolCall.error}`;
          break;
        }
      }

      messages.push({ role: 'user', content: toolResults });

      if (shouldBreakDueToRepeatedFailures) {
        break;
      }
    }

    return {
      output: finalOutput,
      tokenUsage: totalTokenUsage,
    };
  }

  private callAnthropicRaw(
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
        max_tokens: agent.parameters.maxTokens ?? 1024,
        messages,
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
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (res.statusCode === 200) {
                resolve({
                  content: parsed.content || [],
                  stopReason: parsed.stop_reason || 'end_turn',
                  tokenUsage: parsed.usage
                    ? {
                        inputTokens: parsed.usage.input_tokens,
                        outputTokens: parsed.usage.output_tokens,
                      }
                    : undefined,
                });
              } else {
                reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
              }
            } catch {
              reject(new Error(`Failed to parse response: ${data}`));
            }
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

  private async callOpenAIWithTools(
    agent: Agent,
    input: string,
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

    const messages: Array<{ role: string; content?: string | null; tool_calls?: unknown[]; tool_call_id?: string }> = [];

    if (agent.systemPrompt) {
      messages.push({ role: 'system', content: agent.systemPrompt });
    }
    messages.push({ role: 'user', content: input });

    const totalTokenUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    let finalOutput = '';
    const maxIterations = 10;

    // Track consecutive failures of the same tool to detect retry loops
    let lastFailedTool: string | null = null;
    let consecutiveFailures = 0;
    const maxConsecutiveFailures = 3;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const response = await this.callOpenAIRaw(agent, messages, openaiTools, apiKey);

      if (response.tokenUsage) {
        totalTokenUsage.inputTokens += response.tokenUsage.inputTokens;
        totalTokenUsage.outputTokens += response.tokenUsage.outputTokens;
      }

      const assistantMessage = response.message;

      if (assistantMessage.content) {
        finalOutput = assistantMessage.content;
      }

      if (!assistantMessage.tool_calls || assistantMessage.tool_calls.length === 0) {
        break;
      }

      messages.push({ role: 'assistant', ...assistantMessage });

      let shouldBreakDueToRepeatedFailures = false;

      for (const toolCall of assistantMessage.tool_calls) {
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

        let resultContent = '';

        if (serverId) {
          const result = await mcpClientManager.callTool(serverId, toolCall.function.name, args);
          trackedCall.output = result.output;
          trackedCall.error = result.error;
          trackedCall.durationMs = result.durationMs;
          resultContent = result.error || result.output;

          // Track consecutive failures of the same tool
          if (result.error) {
            if (lastFailedTool === toolCall.function.name) {
              consecutiveFailures++;
            } else {
              lastFailedTool = toolCall.function.name;
              consecutiveFailures = 1;
            }
          } else {
            lastFailedTool = null;
            consecutiveFailures = 0;
          }
        } else {
          trackedCall.error = 'Server not found';
          resultContent = 'Error: Server not found';
        }

        toolCallsTracker.push(trackedCall);

        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: resultContent,
        });

        // Check if we should stop due to repeated failures
        if (consecutiveFailures >= maxConsecutiveFailures) {
          shouldBreakDueToRepeatedFailures = true;
          finalOutput = `Tool "${lastFailedTool}" failed ${consecutiveFailures} consecutive times. Stopping to prevent infinite retry loop. Last error: ${trackedCall.error}`;
          break;
        }
      }

      if (shouldBreakDueToRepeatedFailures) {
        break;
      }
    }

    return {
      output: finalOutput,
      tokenUsage: totalTokenUsage,
    };
  }

  private callOpenAIRaw(
    agent: Agent,
    messages: Array<{ role: string; content?: string | null; tool_calls?: unknown[]; tool_call_id?: string }>,
    tools: Array<{ type: 'function'; function: { name: string; description: string; parameters: object } }>,
    apiKey: string
  ): Promise<{
    message: { content?: string; tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }> };
    tokenUsage?: TokenUsage;
  }> {
    return new Promise((resolve, reject) => {
      const body: Record<string, unknown> = {
        model: agent.model,
        messages,
        temperature: agent.parameters.temperature ?? 0.7,
        max_tokens: agent.parameters.maxTokens ?? 1024,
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
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (res.statusCode === 200) {
                const choice = parsed.choices?.[0];
                resolve({
                  message: choice?.message || {},
                  tokenUsage: parsed.usage
                    ? {
                        inputTokens: parsed.usage.prompt_tokens,
                        outputTokens: parsed.usage.completion_tokens,
                      }
                    : undefined,
                });
              } else {
                reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
              }
            } catch {
              reject(new Error(`Failed to parse response: ${data}`));
            }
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

  private async runJudge(
    judge: Judge,
    workflow: Workflow,
    execution: WorkflowExecution,
    settings: Settings
  ): Promise<JudgeResult> {
    // Build judge prompt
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

    switch (judge.scoringMethod) {
      case 'binary':
        judgePrompt += `Respond with a JSON object: {"passed": true/false, "reasoning": "your explanation"}`;
        break;
      case 'numeric': {
        const maxScore = judge.numericConfig?.maxScore ?? 10;
        const passThreshold = judge.numericConfig?.passThreshold ?? 7;
        judgePrompt += `Score from 0 to ${maxScore}. A score of ${passThreshold} or higher is passing.
Respond with a JSON object: {"score": <0-${maxScore}>, "reasoning": "your explanation"}`;
        break;
      }
      case 'rubric':
        if (judge.rubric) {
          judgePrompt += `Score using this rubric:\n`;
          for (const criterion of judge.rubric.criteria) {
            judgePrompt += `- ${criterion.name} (max ${criterion.maxScore}): ${criterion.description}\n`;
          }
          judgePrompt += `Respond with a JSON object: {"score": <total score>, "criteria": {<criterion_name>: <score>, ...}, "reasoning": "your explanation"}`;
        }
        break;
    }

    let response: string;
    if (judge.provider === 'anthropic') {
      response = await this.callAnthropicForJudge(judge, judgePrompt, settings.apiKeys.anthropic || '');
    } else if (judge.provider === 'openai') {
      response = await this.callOpenAIForJudge(judge, judgePrompt, settings.apiKeys.openai || '');
    } else {
      throw new Error(`Unsupported judge provider: ${judge.provider}`);
    }

    return this.parseJudgeResponse(judge, response);
  }

  private parseJudgeResponse(judge: Judge, response: string): JudgeResult {
    try {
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
      // Fall through
    }

    const lowerResponse = response.toLowerCase();
    return {
      reasoning: response,
      passed: lowerResponse.includes('pass') && !lowerResponse.includes('fail'),
    };
  }

  private callAnthropicForJudge(judge: Judge, input: string, apiKey: string): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!apiKey) {
        reject(new Error('Anthropic API key not configured'));
        return;
      }

      const postData = JSON.stringify({
        model: judge.model,
        max_tokens: 1024,
        system: judge.systemPrompt || undefined,
        messages: [{ role: 'user', content: input }],
      });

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
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (res.statusCode === 200) {
                const textContent = parsed.content?.find(
                  (c: { type: string }) => c.type === 'text'
                );
                resolve(textContent?.text || '');
              } else {
                reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
              }
            } catch {
              reject(new Error(`Failed to parse response: ${data}`));
            }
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

  private callOpenAIForJudge(judge: Judge, input: string, apiKey: string): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!apiKey) {
        reject(new Error('OpenAI API key not configured'));
        return;
      }

      const messages = [];
      if (judge.systemPrompt) {
        messages.push({ role: 'system', content: judge.systemPrompt });
      }
      messages.push({ role: 'user', content: input });

      const postData = JSON.stringify({
        model: judge.model,
        messages,
        temperature: 0.3,
        max_tokens: 1024,
      });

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
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (res.statusCode === 200) {
                resolve(parsed.choices?.[0]?.message?.content || '');
              } else {
                reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
              }
            } catch {
              reject(new Error(`Failed to parse response: ${data}`));
            }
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

export const workflowRunner = new WorkflowRunner();
