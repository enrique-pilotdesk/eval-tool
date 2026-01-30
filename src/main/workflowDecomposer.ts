import https from 'node:https';
import type {
  Agent,
  Settings,
  WorkflowStep,
  StepRetryPolicy,
  WorkflowVariable,
} from '../shared/types';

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
  async decompose(
    task: string,
    agent: Agent,
    settings: Settings
  ): Promise<DecompositionResult> {
    try {
      const userPrompt = `Decompose this task into executable steps:\n\n${task}`;

      let response: string;
      if (agent.provider === 'anthropic') {
        response = await this.callAnthropic(userPrompt, settings.apiKeys.anthropic || '');
      } else if (agent.provider === 'openai') {
        response = await this.callOpenAI(userPrompt, settings.apiKeys.openai || '');
      } else {
        throw new Error(`Unsupported provider: ${agent.provider}`);
      }

      // Parse the JSON response
      const parsed = this.parseResponse(response);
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

  private callAnthropic(userPrompt: string, apiKey: string): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!apiKey) {
        reject(new Error('Anthropic API key not configured'));
        return;
      }

      const postData = JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 4096,
        system: DECOMPOSITION_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userPrompt }],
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

  private callOpenAI(userPrompt: string, apiKey: string): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!apiKey) {
        reject(new Error('OpenAI API key not configured'));
        return;
      }

      const postData = JSON.stringify({
        model: 'gpt-4o',
        messages: [
          { role: 'system', content: DECOMPOSITION_SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.7,
        max_tokens: 4096,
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

export const workflowDecomposer = new WorkflowDecomposer();
