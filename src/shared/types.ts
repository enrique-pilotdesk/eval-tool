// Core data types for EvalTool

export interface Agent {
  id: string;
  name: string;
  description?: string;
  provider: 'anthropic' | 'openai' | 'custom';
  model: string;
  systemPrompt: string;
  tools: Tool[];
  skills: Skill[];
  parameters: ModelParameters;
  createdAt: string;
  updatedAt: string;
}

export interface Tool {
  id: string;
  name: string;
  type: 'builtin' | 'mcp' | 'custom';
  description: string;
  schema?: object;
  config?: object;
}

export interface Skill {
  id: string;
  name: string;
  prompt: string;
}

export interface ModelParameters {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  stopSequences?: string[];
}

export interface TestSuite {
  id: string;
  name: string;
  description?: string;
  prompts: TestPrompt[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TestPrompt {
  id: string;
  input: string;
  expectedBehavior?: string;
  expectedOutput?: string;
  tags: string[];
}

export interface Evaluation {
  id: string;
  name: string;
  agentId: string;
  testSuiteId: string;
  judgeId?: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  results: EvaluationResult[];
  summary?: EvaluationSummary;
  runs?: EvaluationRun[]; // History of previous runs
  createdAt: string;
  completedAt?: string;
}

export interface EvaluationRun {
  id: string;
  results: EvaluationResult[];
  summary: EvaluationSummary;
  startedAt: string;
  completedAt: string;
}

export interface EvaluationResult {
  promptId: string;
  input: string;
  output: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  latencyMs: number;
  tokenUsage?: TokenUsage;
  judgeResult?: JudgeResult;
  error?: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface JudgeResult {
  passed?: boolean;
  score?: number;
  reasoning: string;
  criteria?: Record<string, number>;
}

export interface EvaluationSummary {
  totalPrompts: number;
  completed: number;
  passed: number;
  failed: number;
  averageScore?: number;
  averageLatencyMs: number;
}

export interface Judge {
  id: string;
  name: string;
  description?: string;
  provider: 'anthropic' | 'openai' | 'custom';
  model: string;
  systemPrompt: string;
  scoringMethod: 'binary' | 'numeric' | 'rubric';
  numericConfig?: NumericScoringConfig; // For numeric: score range and threshold
  rubric?: JudgeRubric; // For rubric: criteria list
  createdAt: string;
  updatedAt: string;
}

export interface NumericScoringConfig {
  maxScore: number;
  passThreshold: number;
}

export interface JudgeRubric {
  criteria: RubricCriterion[];
  maxScore: number;
}

export interface RubricCriterion {
  name: string;
  description: string;
  weight: number;
  maxScore: number;
}

export interface Settings {
  dataPath: string;
  apiKeys: ApiKeys;
  defaults: DefaultSettings;
  ui: UiSettings;
}

export interface ApiKeys {
  anthropic?: string;
  openai?: string;
  custom?: { name: string; key: string; baseUrl: string }[];
}

export interface DefaultSettings {
  provider: 'anthropic' | 'openai' | 'custom';
  model: string;
  temperature: number;
  maxTokens: number;
}

export interface UiSettings {
  theme: 'light' | 'dark' | 'system';
  compactMode: boolean;
}

// IPC Channel types
export type IpcChannels =
  | 'storage:read'
  | 'storage:write'
  | 'storage:delete'
  | 'storage:list'
  | 'settings:get'
  | 'settings:set'
  | 'evaluation:run'
  | 'evaluation:stop';

export type EntityType = 'agents' | 'testSuites' | 'evaluations' | 'judges';
