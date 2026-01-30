/**
 * Workflow Runner Module (Refactored)
 *
 * Orchestrates multi-step workflow execution using AI SDK-based modules.
 * Reduced from 2,111 lines to ~250 lines by extracting:
 * - Provider code → src/main/ai/agent.ts
 * - Tool definitions → src/main/tools/definitions.ts
 * - Judge execution → src/main/judges/runner.ts
 * - Variable handling → src/main/workflows/variables.ts
 * - Context building → src/main/workflows/context.ts
 */

import { storage } from '../storage';
import { settings } from '../settings';
import { mcpClientManager } from '../mcpClient';
import { runAgent } from '../ai/agent';
import { runWorkflowJudge, evaluateStepOutput } from '../judges/runner';
import { buildToolDefinitions, createServerMap } from '../tools/definitions';
import { resolveVariables, extractVariables } from './variables';
import { buildWorkflowPrompt, buildFollowUpPrompt } from './context';
import { getFastModel, isProviderSupported } from '../ai/provider';
import type {
  Agent,
  Workflow,
  WorkflowExecution,
  WorkflowExecutionRun,
  WorkflowStep,
  WorkflowStepResult,
  WorkflowContext,
  WorkflowProgress,
  Settings,
  McpServer,
  Judge,
  ToolCall,
  TokenUsage,
} from '../../shared/types';
import type { SupportedProvider } from '../ai/types';

type ProgressCallback = (progress: WorkflowProgress) => void;

interface RunOptions {
  startFromStep?: number;
}

const MAX_CONTINUATIONS = 2;

class WorkflowRunner {
  private runningExecutions: Map<string, AbortController> = new Map();

  async run(
    executionId: string,
    onProgress: ProgressCallback,
    options: RunOptions = {}
  ): Promise<void> {
    const { startFromStep = 0 } = options;
    const abortController = new AbortController();
    this.runningExecutions.set(executionId, abortController);

    try {
      // Load entities
      const execution = await storage.read<WorkflowExecution>('workflowExecutions', executionId);
      if (!execution) throw new Error('Workflow execution not found');

      const workflow = await storage.read<Workflow>('workflows', execution.workflowId);
      if (!workflow) throw new Error('Workflow not found');

      const currentSettings = settings.get();

      const defaultAgent = await storage.read<Agent>('agents', workflow.decompositionAgentId);
      if (!defaultAgent) throw new Error('Default agent not found');

      const mcpServers = await this.loadMcpServers(defaultAgent);

      // Save previous run to history if starting fresh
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

      // Initialize execution state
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
        execution.context = { variables: {}, outputs: {}, userInputs: {} };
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

        // Get agent for this step
        let stepAgent = defaultAgent;
        let stepMcpServers = mcpServers;
        if (step.agentId) {
          const overrideAgent = await storage.read<Agent>('agents', step.agentId);
          if (overrideAgent) {
            stepAgent = overrideAgent;
            stepMcpServers = await this.loadMcpServers(overrideAgent);
          }
        }

        const success = await this.executeStepWithRetry(
          step, stepResult, execution, workflow, stepAgent,
          currentSettings, stepMcpServers, abortController, onProgress
        );

        if (!success) {
          // executeStepWithRetry may have set status to 'paused' internally
          if ((execution.status as string) === 'paused') {
            await storage.write('workflowExecutions', execution);
            return;
          }
          execution.status = 'failed';
          await storage.write('workflowExecutions', execution);
          onProgress(this.buildProgress(execution, workflow));
          return;
        }

        // Update context
        execution.context.outputs[step.id] = stepResult.output;
        if (Object.keys(stepResult.extractedVariables).length > 0) {
          execution.context.variables[step.id] = stepResult.extractedVariables;
        }

        await storage.write('workflowExecutions', execution);
        onProgress(this.buildProgress(execution, workflow));
      }

      // Set final output
      const lastStep = workflow.steps[workflow.steps.length - 1];
      execution.finalOutput = execution.context.outputs[lastStep.id] || '';

      // Run judge if configured
      if (workflow.judgeId) {
        const judge = await storage.read<Judge>('judges', workflow.judgeId);
        if (judge) {
          try {
            const judgeResult = await runWorkflowJudge(judge, workflow, execution);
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
  }

  async resumeWithInput(
    executionId: string,
    userInput: string,
    onProgress: ProgressCallback
  ): Promise<void> {
    const execution = await storage.read<WorkflowExecution>('workflowExecutions', executionId);
    if (!execution || execution.status !== 'paused') {
      throw new Error('Execution not found or not paused');
    }

    const currentStepResult = execution.stepResults[execution.currentStepIndex];
    execution.context.userInputs[currentStepResult.stepId] = userInput;
    execution.status = 'running';
    await storage.write('workflowExecutions', execution);

    await this.run(executionId, onProgress, { startFromStep: execution.currentStepIndex });
  }

  async skipPausedStep(executionId: string, onProgress: ProgressCallback): Promise<void> {
    const execution = await storage.read<WorkflowExecution>('workflowExecutions', executionId);
    if (!execution || execution.status !== 'paused') {
      throw new Error('Execution not found or not paused');
    }

    const currentStepResult = execution.stepResults[execution.currentStepIndex];
    currentStepResult.status = 'skipped';
    execution.status = 'running';
    await storage.write('workflowExecutions', execution);

    const nextStepIndex = execution.currentStepIndex + 1;
    const workflow = await storage.read<Workflow>('workflows', execution.workflowId);
    if (workflow && nextStepIndex < workflow.steps.length) {
      await this.run(executionId, onProgress, { startFromStep: nextStepIndex });
    } else {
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
      if (abortController.signal.aborted) return false;

      stepResult.status = 'running';
      stepResult.attemptNumber = attempt;
      await storage.write('workflowExecutions', execution);
      onProgress(this.buildProgress(execution, workflow));

      try {
        const resolvedPrompt = resolveVariables(
          step.prompt,
          execution.context,
          workflow.steps,
          step.retryPolicy,
          stepResult.retryHistory
        );

        const workflowPrompt = buildWorkflowPrompt(
          resolvedPrompt,
          step,
          step.outputVariables || []
        );
        stepResult.resolvedPrompt = resolvedPrompt;

        const startTime = Date.now();
        const result = await this.executeStepWithContinuation(
          workflowPrompt, agent, settings, mcpServers,
          execution.context, workflow.steps, step.outputVariables || [],
          (content, role) => {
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

        if (result.error) {
          throw new Error(result.error);
        }

        stepResult.extractedVariables = extractVariables(result.output, step.outputVariables || []);
        stepResult.status = 'completed';
        stepResult.error = undefined;
        return true;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';

        stepResult.retryHistory.push({
          attemptNumber: attempt,
          output: stepResult.output,
          error: errorMessage,
          timestamp: new Date().toISOString(),
        });

        if (attempt < maxAttempts && step.retryPolicy.mode === 'auto-retry-with-context') {
          continue;
        }

        if (step.retryPolicy.mode === 'pause-and-prompt') {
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
          return true;
        }

        stepResult.status = 'failed';
        stepResult.error = errorMessage;
        return false;
      }
    }

    return false;
  }

  private async executeStepWithContinuation(
    prompt: string,
    agent: Agent,
    settings: Settings,
    mcpServers: McpServer[],
    context: WorkflowContext,
    steps: WorkflowStep[],
    outputVariables: { name: string }[],
    onStream?: (content: string, role: 'user' | 'assistant') => void
  ): Promise<{
    output: string;
    toolCalls?: ToolCall[];
    tokenUsage?: TokenUsage;
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string; timestamp: string }>;
    error?: string;
  }> {
    const tools = buildToolDefinitions(mcpServers);
    const serverMap = createServerMap(mcpServers);

    const conversationHistory: Array<{ role: 'user' | 'assistant'; content: string; timestamp: string }> = [];
    let continuationAttempts = 0;

    conversationHistory.push({ role: 'user', content: prompt, timestamp: new Date().toISOString() });

    let lastResult = await this.executeConversationTurn(agent, conversationHistory, settings, tools, serverMap, onStream);
    conversationHistory.push({ role: 'assistant', content: lastResult.output, timestamp: new Date().toISOString() });

    // Check if step needs continuation
    while (continuationAttempts < MAX_CONTINUATIONS) {
      if (!isProviderSupported(agent.provider)) break;

      // Quick check: if we have output variables defined and can extract them all,
      // consider the step complete without making an LLM evaluation call
      if (outputVariables.length > 0) {
        const extracted = extractVariables(lastResult.output, outputVariables as Parameters<typeof extractVariables>[1]);
        const allVariablesExtracted = outputVariables.every(
          (v) => extracted[v.name] !== undefined && extracted[v.name] !== ''
        );
        if (allVariablesExtracted) {
          return { ...lastResult, conversationHistory };
        }
      }

      const evaluation = await evaluateStepOutput(
        lastResult.output,
        prompt,
        agent.provider as SupportedProvider,
        getFastModel(agent.provider as SupportedProvider)
      );

      if (evaluation.evaluationError) {
        throw new Error(`Step evaluation failed: ${evaluation.evaluationError}`);
      }

      if (evaluation.status === 'complete') {
        return { ...lastResult, conversationHistory };
      }

      if (evaluation.status === 'failed') {
        return {
          ...lastResult,
          conversationHistory,
          error: evaluation.reason || 'Step evaluation determined task failed',
        };
      }

      // needs_info - continue the conversation
      continuationAttempts++;
      const followUp = buildFollowUpPrompt(evaluation.missingInfo);
      conversationHistory.push({ role: 'user', content: followUp, timestamp: new Date().toISOString() });

      lastResult = await this.executeConversationTurn(agent, conversationHistory, settings, tools, serverMap, onStream);
      conversationHistory.push({ role: 'assistant', content: lastResult.output, timestamp: new Date().toISOString() });
    }

    // Check final output
    if (!lastResult.output || lastResult.output.trim().length === 0) {
      return {
        ...lastResult,
        conversationHistory,
        error: 'Step failed: No response generated after maximum continuation attempts',
      };
    }

    return { ...lastResult, conversationHistory };
  }

  private async executeConversationTurn(
    agent: Agent,
    history: Array<{ role: 'user' | 'assistant'; content: string; timestamp?: string }>,
    settings: Settings,
    tools: ReturnType<typeof buildToolDefinitions>,
    serverMap: Map<string, McpServer>,
    onStream?: (content: string, role: 'user' | 'assistant') => void
  ) {
    // Stream the last user message
    if (onStream && history.length > 0) {
      const lastMsg = history[history.length - 1];
      if (lastMsg.role === 'user') {
        onStream(lastMsg.content, 'user');
      }
    }

    const result = await runAgent({
      config: {
        provider: agent.provider as SupportedProvider,
        model: agent.model,
        systemPrompt: agent.systemPrompt,
        maxTokens: agent.parameters.maxTokens,
        temperature: agent.parameters.temperature,
      },
      prompt: history[history.length - 1].content,
      history: history.slice(0, -1).map(h => ({ role: h.role, content: h.content })),
      tools,
      serverMap: new Map(Array.from(serverMap.entries()).map(([k, v]) => [k, { name: v.name }])),
      onStream,
    });

    return result;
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
}

export const workflowRunner = new WorkflowRunner();
