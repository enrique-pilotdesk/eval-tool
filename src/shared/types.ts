// Core data types for EvalTool

export interface Agent {
  id: string;
  name: string;
  description?: string;
  provider: 'anthropic' | 'openai' | 'google' | 'custom';
  model: string;
  systemPrompt: string;
  tools: Tool[];
  skills: Skill[];
  parameters: ModelParameters;
  mcpServerIds: string[];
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
  status: 'pending' | 'running' | 'judging' | 'completed' | 'failed';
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
  toolCalls?: ToolCall[];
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
  provider: 'anthropic' | 'openai' | 'google' | 'custom';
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
  google?: string;
  custom?: { name: string; key: string; baseUrl: string }[];
}

export interface DefaultSettings {
  provider: 'anthropic' | 'openai' | 'google' | 'custom';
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

export type EntityType = 'agents' | 'testSuites' | 'evaluations' | 'judges' | 'mcpServers' | 'chatSessions' | 'workflows' | 'workflowExecutions';

// MCP Server types
export interface McpServer {
  id: string;
  name: string;
  description?: string;
  url: string;
  auth: McpServerAuth;
  enabled: boolean;
  availableTools: McpToolDefinition[];
  lastConnected?: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpServerAuth {
  type: 'none' | 'api_key' | 'bearer' | 'custom_headers';
  apiKey?: string;
  bearerToken?: string;
  customHeaders?: Record<string, string>;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: object;
}

// Tool execution tracking
export interface ToolCall {
  id: string;
  toolName: string;
  serverId: string;
  serverName: string;
  input: Record<string, unknown>;
  output?: string;
  error?: string;
  durationMs?: number;
}

// Chat session types for Playground
export interface ChatSession {
  id: string;
  name: string;
  agentId: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCall[];
  agentId?: string;
  agentName?: string;
  model?: string;
  tokenUsage?: TokenUsage;
  latencyMs?: number;
  timestamp: string;
}

// Workflow types for multi-step task execution

export interface Workflow {
  id: string;
  name: string;
  description?: string;
  originalTask: string;                    // Natural language task
  decompositionAgentId: string;            // Agent used for decomposition
  steps: WorkflowStep[];
  decompositionStatus: 'pending' | 'completed' | 'failed';
  decompositionError?: string;
  judgeId?: string;
  expectedOutcome?: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStep {
  id: string;
  name: string;
  prompt: string;
  agentId?: string;                        // Override default agent
  expectedOutputDescription?: string;
  outputVariables?: WorkflowVariable[];
  retryPolicy: StepRetryPolicy;
  order: number;
}

export interface WorkflowVariable {
  name: string;
  extractionMethod: 'full_output' | 'json_path' | 'regex';
  extractionPattern?: string;
}

export interface StepRetryPolicy {
  mode: 'auto-retry-with-context' | 'pause-and-prompt' | 'skip' | 'fail-fast';
  maxRetries?: number;
  retryPromptTemplate?: string;
}

// Workflow execution tracking

export interface WorkflowExecution {
  id: string;
  workflowId: string;
  name: string;
  status: 'pending' | 'running' | 'paused' | 'completed' | 'failed';
  currentStepIndex: number;
  stepResults: WorkflowStepResult[];
  context: WorkflowContext;
  finalOutput?: string;
  judgeResult?: JudgeResult;
  startedAt?: string;
  completedAt?: string;
  runs?: WorkflowExecutionRun[];
  createdAt: string;
}

export interface WorkflowExecutionRun {
  id: string;
  stepResults: WorkflowStepResult[];
  context: WorkflowContext;
  finalOutput?: string;
  judgeResult?: JudgeResult;
  startedAt: string;
  completedAt: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export interface WorkflowStepResult {
  stepId: string;
  stepName: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'paused';
  resolvedPrompt: string;
  output: string;
  extractedVariables: Record<string, string>;
  toolCalls?: ToolCall[];
  attemptNumber: number;
  retryHistory?: StepRetryAttempt[];
  conversationHistory?: ConversationTurn[];  // Multi-turn conversation within step
  error?: string;
  latencyMs: number;
  tokenUsage?: TokenUsage;
}

export interface StepRetryAttempt {
  attemptNumber: number;
  output: string;
  error?: string;
  timestamp: string;
}

export interface WorkflowContext {
  variables: Record<string, Record<string, string>>;  // stepId -> varName -> value
  outputs: Record<string, string>;                     // stepId -> full output
  userInputs: Record<string, string>;                  // User input during pause
}

export interface WorkflowProgress {
  executionId: string;
  status: 'running' | 'paused' | 'completed' | 'failed';
  currentStepIndex: number;
  totalSteps: number;
  currentStepName: string;
  stepResults: WorkflowStepResult[];
  pauseReason?: string;
  pauseContext?: { stepId: string; error: string; previousAttempts: StepRetryAttempt[] };
  error?: string;
  // Streaming support
  streamingContent?: string;
  streamingRole?: 'user' | 'assistant';
}
