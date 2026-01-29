# Data Model

All data is stored as JSON files in `~/Documents/EvalTool/`.

## Agent

**File location:** `~/Documents/EvalTool/agents/{id}.json`

```typescript
interface Agent {
  id: string;                    // UUID
  name: string;                  // Display name
  description?: string;          // Optional description

  // Model configuration
  model: {
    provider: 'anthropic' | 'openai' | 'custom';
    modelId: string;             // e.g., "claude-sonnet-4-20250514"
    apiKeyRef?: string;          // Reference to stored API key
    baseUrl?: string;            // For custom endpoints
  };

  // Prompt configuration
  systemPrompt: string;

  // Tools available to the agent
  tools: Tool[];

  // Skills/capabilities
  skills: Skill[];

  // Model parameters
  parameters: {
    temperature?: number;
    maxTokens?: number;
    topP?: number;
    stopSequences?: string[];
  };

  // Metadata
  createdAt: string;             // ISO timestamp
  updatedAt: string;             // ISO timestamp
}

interface Tool {
  name: string;
  description: string;
  inputSchema: object;           // JSON Schema
  handler: 'builtin' | 'mcp' | 'custom';
  config?: object;               // Handler-specific config
}

interface Skill {
  name: string;
  description: string;
  prompt: string;                // Skill instructions
}
```

## Test Suite

**File location:** `~/Documents/EvalTool/test-suites/{id}.json`

```typescript
interface TestSuite {
  id: string;                    // UUID
  name: string;
  description?: string;

  prompts: TestPrompt[];

  // Metadata
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

interface TestPrompt {
  id: string;                    // UUID
  input: string;                 // The prompt text

  // Optional hints for judging
  expectedBehavior?: string;     // Description of expected behavior
  expectedOutput?: string;       // Expected output (exact or pattern)

  // Categorization
  tags?: string[];

  // Optional conversation context
  conversationHistory?: Message[];
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
}
```

## Evaluation

**File location:** `~/Documents/EvalTool/evaluations/{id}.json`

```typescript
interface Evaluation {
  id: string;                    // UUID

  // References
  agentId: string;
  testSuiteId: string;
  judgeId?: string;              // Optional judge for scoring

  // Status
  status: 'pending' | 'running' | 'completed' | 'failed';
  progress?: {
    completed: number;
    total: number;
  };

  // Results
  results: EvaluationResult[];

  // Summary (computed after completion)
  summary?: {
    totalPrompts: number;
    passed: number;
    failed: number;
    avgScore?: number;
    duration: number;            // ms
  };

  // Metadata
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  error?: string;                // Error message if failed
}

interface EvaluationResult {
  promptId: string;

  // Agent response
  response: {
    content: string;
    toolCalls?: ToolCall[];
    duration: number;            // ms
    tokenUsage?: {
      input: number;
      output: number;
    };
  };

  // Judge evaluation (if judge was used)
  judgment?: {
    passed: boolean;
    score?: number;              // 0-100 or custom scale
    reasoning: string;
    criteria?: Record<string, boolean | number>;
  };
}

interface ToolCall {
  name: string;
  input: object;
  output?: string;
}
```

## Judge

**File location:** `~/Documents/EvalTool/judges/{id}.json`

```typescript
interface Judge {
  id: string;                    // UUID
  name: string;
  description?: string;

  // Model configuration (same as Agent)
  model: {
    provider: 'anthropic' | 'openai' | 'custom';
    modelId: string;
    apiKeyRef?: string;
    baseUrl?: string;
  };

  // Judging configuration
  systemPrompt: string;          // Judging instructions

  scoringMethod: 'binary' | 'numeric' | 'rubric';

  // For numeric scoring
  scoreRange?: {
    min: number;
    max: number;
  };

  // For rubric-based scoring
  rubric?: {
    criteria: RubricCriterion[];
  };

  // Output parsing
  outputFormat: 'json' | 'text';

  // Metadata
  createdAt: string;
  updatedAt: string;
}

interface RubricCriterion {
  name: string;
  description: string;
  weight: number;                // 0-1, weights should sum to 1
  scoringGuide?: string;         // How to score this criterion
}
```

## Settings

**File location:** `~/Documents/EvalTool/settings.json`

```typescript
interface Settings {
  // API Keys (encrypted references)
  apiKeys: {
    anthropic?: string;
    openai?: string;
    custom?: Record<string, string>;
  };

  // Default configurations
  defaults: {
    model?: {
      provider: string;
      modelId: string;
    };
    parameters?: {
      temperature: number;
      maxTokens: number;
    };
  };

  // UI preferences
  ui: {
    theme: 'light' | 'dark' | 'system';
    compactMode: boolean;
  };
}
```

## File Naming Convention

- All entities use UUID v4 for their `id` field
- Filenames match the entity `id`: `{id}.json`
- Timestamps are ISO 8601 format: `2024-01-15T10:30:00.000Z`
