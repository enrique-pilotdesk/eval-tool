/**
 * Evaluation Runner Module (Refactored)
 *
 * Orchestrates test suite evaluation using AI SDK-based modules.
 * Reduced from 1,158 lines to ~200 lines by extracting:
 * - Provider code → src/main/ai/agent.ts
 * - Tool definitions → src/main/tools/definitions.ts
 * - Judge execution → src/main/judges/runner.ts
 * - Batch processing → src/main/evaluations/batch.ts
 */

import { storage } from '../storage';
import { settings } from '../settings';
import { mcpClientManager } from '../mcpClient';
import { runAgent } from '../ai/agent';
import { runEvaluationJudge } from '../judges/runner';
import { buildToolDefinitions, createServerMap } from '../tools/definitions';
import { processBatchWithAbort } from './batch';
import type {
  Agent,
  TestSuite,
  Evaluation,
  EvaluationResult,
  EvaluationRun,
  Judge,
  Settings,
  McpServer,
} from '../../shared/types';
import type { SupportedProvider } from '../ai/types';

type ProgressCallback = (progress: EvaluationProgress) => void;

export interface EvaluationProgress {
  evaluationId: string;
  status: 'running' | 'judging' | 'completed' | 'failed';
  currentPrompt: number;
  totalPrompts: number;
  results?: EvaluationResult[];
  error?: string;
}

interface RunOptions {
  retryFailedOnly?: boolean;
  batchSize?: number;
}

const DEFAULT_BATCH_SIZE = 3;

class EvaluationRunner {
  private runningEvaluations: Map<string, AbortController> = new Map();

  async run(
    evaluationId: string,
    onProgress: ProgressCallback,
    options: RunOptions = {}
  ): Promise<void> {
    const { retryFailedOnly = false, batchSize = DEFAULT_BATCH_SIZE } = options;
    const abortController = new AbortController();
    this.runningEvaluations.set(evaluationId, abortController);

    try {
      // Load entities
      const evaluation = await storage.read<Evaluation>('evaluations', evaluationId);
      if (!evaluation) throw new Error('Evaluation not found');

      const agent = await storage.read<Agent>('agents', evaluation.agentId);
      if (!agent) throw new Error('Agent not found');

      const testSuite = await storage.read<TestSuite>('testSuites', evaluation.testSuiteId);
      if (!testSuite) throw new Error('Test suite not found');

      const currentSettings = settings.get();
      const mcpServers = await this.loadMcpServers(agent);

      // Handle retry vs full run
      if (retryFailedOnly) {
        evaluation.status = 'running';
        for (const result of evaluation.results) {
          if (result.status === 'failed' || result.error) {
            result.status = 'pending';
            result.error = undefined;
            result.output = '';
            result.latencyMs = 0;
          }
        }
        await storage.write('evaluations', evaluation);
      } else {
        // Save previous run to history
        if (evaluation.results.length > 0 && evaluation.summary && evaluation.completedAt) {
          const previousRun: EvaluationRun = {
            id: crypto.randomUUID(),
            results: evaluation.results,
            summary: evaluation.summary,
            startedAt: evaluation.createdAt,
            completedAt: evaluation.completedAt,
          };
          evaluation.runs = [...(evaluation.runs || []), previousRun];
        }

        // Initialize results
        evaluation.status = 'running';
        evaluation.results = testSuite.prompts.map((prompt) => ({
          promptId: prompt.id,
          input: prompt.input,
          output: '',
          status: 'pending' as const,
          latencyMs: 0,
        }));
        evaluation.summary = undefined;
        evaluation.completedAt = undefined;
        await storage.write('evaluations', evaluation);
      }

      const totalPrompts = evaluation.results.length;
      const pendingIndices = evaluation.results
        .map((r, i) => (r.status === 'pending' ? i : -1))
        .filter((i) => i !== -1);

      // Process prompts in batches
      const completed = await processBatchWithAbort(
        pendingIndices,
        async (idx) => {
          const result = evaluation.results[idx];
          const prompt = testSuite.prompts.find((p) => p.id === result.promptId);
          if (!prompt) return;

          result.status = 'running';
          await storage.write('evaluations', evaluation);

          try {
            const response = await this.runPrompt(agent, prompt.input, currentSettings, mcpServers);
            result.output = response.output;
            result.latencyMs = response.latencyMs;
            result.tokenUsage = response.tokenUsage;
            result.toolCalls = response.toolCalls;
            result.status = 'completed';
            result.error = undefined;
          } catch (error) {
            result.status = 'failed';
            result.error = error instanceof Error ? error.message : 'Unknown error';
          }
        },
        batchSize,
        abortController.signal,
        (completed) => {
          onProgress({
            evaluationId,
            status: 'running',
            currentPrompt: completed,
            totalPrompts: pendingIndices.length,
            results: evaluation.results,
          });
        }
      );

      if (!completed) {
        evaluation.status = 'failed';
        await storage.write('evaluations', evaluation);
        return;
      }

      await storage.write('evaluations', evaluation);

      // Run judge if configured
      let passed = 0, failed = 0, totalScore = 0, scoredCount = 0;

      if (evaluation.judgeId) {
        const judge = await storage.read<Judge>('judges', evaluation.judgeId);
        if (judge) {
          const toJudge = evaluation.results.filter(
            (r) => r.status === 'completed' && !r.judgeResult
          );

          if (toJudge.length > 0) {
            onProgress({
              evaluationId,
              status: 'judging',
              currentPrompt: 0,
              totalPrompts: toJudge.length,
              results: evaluation.results,
            });
          }

          for (let i = 0; i < toJudge.length; i++) {
            if (abortController.signal.aborted) break;

            const result = toJudge[i];
            const prompt = testSuite.prompts.find((p) => p.id === result.promptId);
            if (!prompt) continue;

            try {
              const judgeResult = await runEvaluationJudge(judge, prompt, result);
              result.judgeResult = judgeResult;
              await storage.write('evaluations', evaluation);

              onProgress({
                evaluationId,
                status: 'judging',
                currentPrompt: i + 1,
                totalPrompts: toJudge.length,
                results: evaluation.results,
              });
            } catch (error) {
              console.error('Judge error:', error);
            }
          }

          // Calculate stats
          for (const result of evaluation.results) {
            if (result.judgeResult) {
              if (result.judgeResult.passed !== undefined) {
                if (result.judgeResult.passed) passed++;
                else failed++;
              }
              if (result.judgeResult.score !== undefined) {
                totalScore += result.judgeResult.score;
                scoredCount++;
              }
            }
          }
        }
      }

      // Generate summary
      const completedResults = evaluation.results.filter((r) => r.status === 'completed');
      evaluation.status = 'completed';
      evaluation.completedAt = new Date().toISOString();
      evaluation.summary = {
        totalPrompts,
        completed: completedResults.length,
        passed,
        failed,
        averageScore: scoredCount > 0 ? totalScore / scoredCount : undefined,
        averageLatencyMs:
          completedResults.length > 0
            ? completedResults.reduce((sum, r) => sum + r.latencyMs, 0) / completedResults.length
            : 0,
      };
      await storage.write('evaluations', evaluation);

      onProgress({
        evaluationId,
        status: 'completed',
        currentPrompt: totalPrompts,
        totalPrompts,
        results: evaluation.results,
      });
    } catch (error) {
      onProgress({
        evaluationId,
        status: 'failed',
        currentPrompt: 0,
        totalPrompts: 0,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      this.runningEvaluations.delete(evaluationId);
      await mcpClientManager.disconnectAll();
    }
  }

  stop(evaluationId: string): void {
    const controller = this.runningEvaluations.get(evaluationId);
    if (controller) {
      controller.abort();
    }
  }

  private async runPrompt(
    agent: Agent,
    input: string,
    settings: Settings,
    mcpServers: McpServer[]
  ) {
    const startTime = Date.now();

    const tools = buildToolDefinitions(mcpServers);
    const serverMap = createServerMap(mcpServers);

    const result = await runAgent({
      config: {
        provider: agent.provider as SupportedProvider,
        model: agent.model,
        systemPrompt: agent.systemPrompt,
        maxTokens: agent.parameters.maxTokens,
        temperature: agent.parameters.temperature,
      },
      prompt: input,
      tools,
      serverMap: new Map(Array.from(serverMap.entries()).map(([k, v]) => [k, { name: v.name }])),
    });

    return {
      output: result.output,
      latencyMs: Date.now() - startTime,
      tokenUsage: result.tokenUsage,
      toolCalls: result.toolCalls,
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
}

export const evaluationRunner = new EvaluationRunner();
