import https from 'node:https';
import { storage } from './storage';
import type {
  Agent,
  TestSuite,
  TestPrompt,
  Evaluation,
  EvaluationResult,
  EvaluationRun,
  Judge,
  JudgeResult,
  Settings,
  TokenUsage,
} from '../shared/types';

type ProgressCallback = (progress: EvaluationProgress) => void;

export interface EvaluationProgress {
  evaluationId: string;
  status: 'running' | 'completed' | 'failed';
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
      // Load evaluation
      const evaluation = await storage.read<Evaluation>('evaluations', evaluationId);
      if (!evaluation) {
        throw new Error('Evaluation not found');
      }

      // Load agent and test suite
      const agent = await storage.read<Agent>('agents', evaluation.agentId);
      if (!agent) {
        throw new Error('Agent not found');
      }

      const testSuite = await storage.read<TestSuite>('testSuites', evaluation.testSuiteId);
      if (!testSuite) {
        throw new Error('Test suite not found');
      }

      // Load settings for API keys
      const settings = await storage.getSettings();

      // Handle retry vs full run
      if (retryFailedOnly) {
        // Keep existing results, only retry failed ones
        evaluation.status = 'running';
        // Mark failed results as pending for retry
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
        // Save previous run to history if there was one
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

        // Initialize all results as pending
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

      // Get indices of prompts that need to run
      const pendingIndices = evaluation.results
        .map((r, i) => (r.status === 'pending' ? i : -1))
        .filter((i) => i !== -1);

      // Process in batches
      for (let batchStart = 0; batchStart < pendingIndices.length; batchStart += batchSize) {
        if (abortController.signal.aborted) {
          evaluation.status = 'failed';
          await storage.write('evaluations', evaluation);
          return;
        }

        const batchIndices = pendingIndices.slice(batchStart, batchStart + batchSize);

        // Mark batch as running
        for (const idx of batchIndices) {
          evaluation.results[idx].status = 'running';
        }
        await storage.write('evaluations', evaluation);

        // Send progress update
        onProgress({
          evaluationId,
          status: 'running',
          currentPrompt: Math.min(batchStart + batchSize, pendingIndices.length),
          totalPrompts: pendingIndices.length,
          results: evaluation.results,
        });

        // Run batch in parallel
        const batchPromises = batchIndices.map(async (idx) => {
          const result = evaluation.results[idx];
          const prompt = testSuite.prompts.find((p) => p.id === result.promptId);
          if (!prompt) return;

          try {
            const response = await this.runPrompt(agent, prompt.input, settings);
            result.output = response.output;
            result.latencyMs = response.latencyMs;
            result.tokenUsage = response.tokenUsage;
            result.status = 'completed';
            result.error = undefined;
          } catch (error) {
            result.status = 'failed';
            result.error = error instanceof Error ? error.message : 'Unknown error';
          }
        });

        await Promise.all(batchPromises);
        await storage.write('evaluations', evaluation);

        // Send progress update after batch
        onProgress({
          evaluationId,
          status: 'running',
          currentPrompt: Math.min(batchStart + batchSize, pendingIndices.length),
          totalPrompts: pendingIndices.length,
          results: evaluation.results,
        });
      }

      // Run judge if configured
      let passed = 0;
      let failed = 0;
      let totalScore = 0;
      let scoredCount = 0;

      if (evaluation.judgeId) {
        const judge = await storage.read<Judge>('judges', evaluation.judgeId);
        if (judge) {
          // Only judge completed results without existing judge results
          const toJudge = evaluation.results.filter(
            (r) => r.status === 'completed' && !r.judgeResult
          );

          for (const result of toJudge) {
            if (abortController.signal.aborted) break;

            const prompt = testSuite.prompts.find((p) => p.id === result.promptId);
            if (!prompt) continue;

            try {
              const judgeResult = await this.runJudge(judge, prompt, result, settings);
              result.judgeResult = judgeResult;
              await storage.write('evaluations', evaluation);
            } catch (error) {
              console.error('Judge error:', error);
            }
          }

          // Calculate stats from all results with judge results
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
    settings: Settings
  ): Promise<{ output: string; latencyMs: number; tokenUsage?: TokenUsage }> {
    const startTime = Date.now();

    if (agent.provider === 'openai') {
      const result = await this.callOpenAI(agent, input, settings.apiKeys.openai || '');
      return {
        ...result,
        latencyMs: Date.now() - startTime,
      };
    } else if (agent.provider === 'anthropic') {
      const result = await this.callAnthropic(agent, input, settings.apiKeys.anthropic || '');
      return {
        ...result,
        latencyMs: Date.now() - startTime,
      };
    } else {
      throw new Error(`Unsupported provider: ${agent.provider}`);
    }
  }

  private callOpenAI(
    agent: Agent,
    input: string,
    apiKey: string
  ): Promise<{ output: string; tokenUsage?: TokenUsage }> {
    return new Promise((resolve, reject) => {
      if (!apiKey) {
        reject(new Error('OpenAI API key not configured'));
        return;
      }

      const messages = [];
      if (agent.systemPrompt) {
        messages.push({ role: 'system', content: agent.systemPrompt });
      }
      messages.push({ role: 'user', content: input });

      const postData = JSON.stringify({
        model: agent.model,
        messages,
        temperature: agent.parameters.temperature ?? 0.7,
        max_tokens: agent.parameters.maxTokens ?? 1024,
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
                resolve({
                  output: parsed.choices?.[0]?.message?.content || '',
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

  private callAnthropic(
    agent: Agent,
    input: string,
    apiKey: string
  ): Promise<{ output: string; tokenUsage?: TokenUsage }> {
    return new Promise((resolve, reject) => {
      if (!apiKey) {
        reject(new Error('Anthropic API key not configured'));
        return;
      }

      const postData = JSON.stringify({
        model: agent.model,
        max_tokens: agent.parameters.maxTokens ?? 1024,
        system: agent.systemPrompt || undefined,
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
                resolve({
                  output: textContent?.text || '',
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

  private async runJudge(
    judge: Judge,
    prompt: TestPrompt,
    result: EvaluationResult,
    settings: Settings
  ): Promise<JudgeResult> {
    // Build the judge prompt
    const judgePrompt = this.buildJudgePrompt(judge, prompt, result);

    // Call the judge model
    let response: { output: string };
    if (judge.provider === 'openai') {
      response = await this.callOpenAIForJudge(judge, judgePrompt, settings.apiKeys.openai || '');
    } else if (judge.provider === 'anthropic') {
      response = await this.callAnthropicForJudge(
        judge,
        judgePrompt,
        settings.apiKeys.anthropic || ''
      );
    } else {
      throw new Error(`Unsupported judge provider: ${judge.provider}`);
    }

    // Parse the judge response
    return this.parseJudgeResponse(judge, response.output);
  }

  private buildJudgePrompt(judge: Judge, prompt: TestPrompt, result: EvaluationResult): string {
    let judgePrompt = `You are evaluating an AI assistant's response.

## Original Prompt
${prompt.input}

## Assistant's Response
${result.output}
`;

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

    switch (judge.scoringMethod) {
      case 'binary':
        judgePrompt += `Evaluate whether the response meets the expected behavior/output above.
Respond with a JSON object: {"passed": true/false, "reasoning": "your explanation"}`;
        break;
      case 'numeric': {
        const maxScore = judge.numericConfig?.maxScore ?? 10;
        const passThreshold = judge.numericConfig?.passThreshold ?? 7;
        judgePrompt += `Score the response from 0 to ${maxScore}.
- A score of ${passThreshold} or higher is considered passing.
- Consider accuracy, completeness, and how well it addresses the prompt.

Respond with a JSON object: {"score": <0-${maxScore}>, "reasoning": "your explanation"}`;
        break;
      }
      case 'rubric':
        if (judge.rubric) {
          judgePrompt += `Score the response using this rubric:\n`;
          for (const criterion of judge.rubric.criteria) {
            judgePrompt += `- ${criterion.name} (max ${criterion.maxScore}): ${criterion.description}\n`;
          }
          judgePrompt += `
Respond with a JSON object: {"score": <total score>, "criteria": {<criterion_name>: <score>, ...}, "reasoning": "your explanation"}`;
        }
        break;
    }

    return judgePrompt;
  }

  private parseJudgeResponse(judge: Judge, response: string): JudgeResult {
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

  private callOpenAIForJudge(
    judge: Judge,
    input: string,
    apiKey: string
  ): Promise<{ output: string }> {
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
        temperature: 0.3, // Lower temperature for consistent judging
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
                resolve({ output: parsed.choices?.[0]?.message?.content || '' });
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

  private callAnthropicForJudge(
    judge: Judge,
    input: string,
    apiKey: string
  ): Promise<{ output: string }> {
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
                resolve({ output: textContent?.text || '' });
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

export const evaluationRunner = new EvaluationRunner();
