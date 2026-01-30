# Workflow Execution

This document describes how the workflow execution system runs multi-step tasks, manages state, and handles variables, retries, and tool integrations.

## Overview

Workflows are multi-step automated tasks that execute sequentially. Each step runs an AI agent with a prompt, collects output, extracts variables, and passes data to subsequent steps. The system supports:

- Sequential step execution with variable passing
- Multiple retry policies for error handling
- Multi-turn conversations within steps
- MCP tool integration
- Real-time progress streaming
- Optional judge evaluation

## Core Concepts

### WorkflowExecution

The runtime state container that tracks an active workflow run:

```typescript
interface WorkflowExecution {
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
  runs?: WorkflowExecutionRun[];  // History of previous runs
}
```

### WorkflowStep

An individual task unit within a workflow:

```typescript
interface WorkflowStep {
  id: string;
  name: string;
  prompt: string;
  agentId?: string;                        // Override default agent
  expectedOutputDescription?: string;
  outputVariables?: WorkflowVariable[];
  retryPolicy: StepRetryPolicy;
  order: number;
}
```

### WorkflowContext

The variable and output accumulator that stores data from completed steps:

```typescript
interface WorkflowContext {
  variables: Record<string, Record<string, string>>;  // stepId -> varName -> value
  outputs: Record<string, string>;                     // stepId -> full output
  userInputs: Record<string, string>;                  // User input during pause
}
```

### State Machine

Workflow execution follows this state progression:

```
pending → running → completed
                 ↘ paused → running (resume)
                 ↘ failed
```

| State | Description |
|-------|-------------|
| `pending` | Created but not started |
| `running` | Actively executing steps |
| `paused` | Waiting for user input (pause-and-prompt) |
| `completed` | All steps finished successfully |
| `failed` | Execution stopped due to error |

## Execution Lifecycle

### 1. Initialization Phase

When a workflow starts:

1. Load the workflow definition and execution record
2. Load the default agent and its MCP servers
3. Save any previous run to history (if restarting)
4. Initialize step results with `pending` status
5. Clear context (variables, outputs, userInputs)
6. Set status to `running`

```typescript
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
```

### 2. Sequential Step Execution

Steps execute in order. For each step:

1. Check for abort signal
2. Load step-specific agent (if override configured)
3. Execute with retry handling
4. Update context with outputs and extracted variables
5. Save progress and emit progress event

### 3. Judge Evaluation

If a judge is configured on the workflow:

1. Load the judge definition
2. Build a judge prompt with workflow details and final output
3. Run the judge and store the result

### 4. Completion Handling

On successful completion:

1. Set `finalOutput` from the last step's output
2. Store judge result (if applicable)
3. Set status to `completed`
4. Record `completedAt` timestamp

## Variable System

### Variable Resolution

The system resolves variable references in step prompts before execution. Supported patterns:

| Pattern | Description | Example |
|---------|-------------|---------|
| `{{step[N].output}}` | Full output from step N (by index) | `{{step[0].output}}` |
| `{{step[N].variable}}` | Named variable from step N | `{{step[0].summary}}` |
| `{{steps.name.output}}` | Full output by step name | `{{steps.research.output}}` |
| `{{steps.name.variable}}` | Named variable by step name | `{{steps.research.findings}}` |
| `{{context.user_input}}` | Most recent user input | Used in retry prompts |
| `{{context.user_inputs.stepId}}` | User input for specific step | `{{context.user_inputs.abc123}}` |

Step names are normalized (lowercased, spaces to underscores) for matching.

**Example prompt with variables:**

```
Based on the research: {{steps.research.output}}

Extract the key findings mentioned: {{step[0].findings}}

Create a summary document.
```

### Variable Extraction

After a step completes, variables are extracted from the output. Three extraction methods:

| Method | Description | Pattern Example |
|--------|-------------|-----------------|
| `full_output` | Entire step output (cleaned of JSON blocks) | N/A |
| `json_path` | Extract from JSON using dot notation | `results[0].name` |
| `regex` | Extract using regular expression | `Error: (.+)` |

```typescript
interface WorkflowVariable {
  name: string;
  extractionMethod: 'full_output' | 'json_path' | 'regex';
  extractionPattern?: string;
}
```

**JSON extraction:**

The system automatically detects JSON in the output:
1. First looks for fenced JSON blocks (` ```json ... ``` `)
2. Falls back to inline JSON objects

**JSON path examples:**

```typescript
// Input: { "items": [{ "name": "foo" }] }
getJsonPath(obj, "items[0].name")  // Returns: "foo"

// Input: { "user": { "email": "test@example.com" } }
getJsonPath(obj, "user.email")  // Returns: "test@example.com"
```

### Context Flow

Data flows between steps through the context:

```
Step 1 executes
    ↓
Output stored in context.outputs[step1.id]
Variables extracted to context.variables[step1.id]
    ↓
Step 2 prompt resolves {{step[0].variable}} from context
    ↓
Step 2 executes with resolved prompt
    ↓
... continues for all steps
```

## Retry Policies

Each step has a retry policy that determines behavior on failure.

### Policy Modes

| Mode | Description | Use Case |
|------|-------------|----------|
| `auto-retry-with-context` | Automatically retry with error context appended | Transient failures, API errors |
| `pause-and-prompt` | Pause execution and wait for user input | Human-in-the-loop decisions |
| `skip` | Mark step as skipped and continue | Optional steps |
| `fail-fast` | Stop workflow immediately | Critical steps |

```typescript
interface StepRetryPolicy {
  mode: 'auto-retry-with-context' | 'pause-and-prompt' | 'skip' | 'fail-fast';
  maxRetries?: number;
  retryPromptTemplate?: string;
}
```

### auto-retry-with-context

Retries automatically with error context:

```typescript
// Default retry context appended to prompt:
`[RETRY CONTEXT: Previous attempt failed with error: ${error}.
Previous output was: ${previousOutput}.
Please try again with a different approach.]`

// Or use custom template:
retryPromptTemplate: "{{original_prompt}}\n\nPrevious error: {{error}}"
```

### pause-and-prompt

Pauses execution for user intervention:

1. Step fails
2. Execution status set to `paused`
3. Progress callback includes `pauseReason` and `pauseContext`
4. User provides input via `resumeWithInput()`
5. Input stored in `context.userInputs[stepId]`
6. Execution resumes

### skip

Marks the step as skipped and continues:

```typescript
if (step.retryPolicy.mode === 'skip') {
  stepResult.status = 'skipped';
  stepResult.error = errorMessage;
  return true;  // Continue to next step
}
```

### fail-fast

Stops immediately on failure:

```typescript
stepResult.status = 'failed';
stepResult.error = errorMessage;
return false;  // Stops workflow
```

## Multi-Turn Conversations

Steps can involve multi-turn conversations when the initial response is incomplete.

### Step Continuation Logic

After each agent response, the system evaluates if the task is complete:

```typescript
const evaluation = await evaluateStepOutput(output, originalPrompt, provider, model);

// evaluation.status can be:
// - 'complete': Task finished successfully
// - 'needs_info': More conversation needed
// - 'failed': Task cannot be completed
```

### MAX_CONTINUATIONS Limit

The system limits continuation attempts to prevent infinite loops:

```typescript
const MAX_CONTINUATIONS = 2;

while (continuationAttempts < MAX_CONTINUATIONS) {
  // Evaluate and potentially continue conversation
  if (evaluation.status === 'complete') break;
  if (evaluation.status === 'failed') throw error;

  // Continue with follow-up prompt
  continuationAttempts++;
  const followUp = buildFollowUpPrompt(evaluation.missingInfo);
  // Execute next turn...
}
```

### Completion Evaluation

The `evaluateStepOutput` function uses a fast model to assess completeness:

```typescript
interface StepEvaluationResult {
  status: 'complete' | 'needs_info' | 'failed';
  reason?: string;
  missingInfo?: string;
  evaluationError?: string;
}
```

## Tool Integration

### MCP Server Connections

Each agent can have configured MCP servers for tool access:

1. Load agent's MCP server IDs
2. Connect to each enabled server
3. Retrieve available tools
4. Build tool definitions for the agent

```typescript
async loadMcpServers(agent: Agent): Promise<McpServer[]> {
  const mcpServers: McpServer[] = [];
  for (const serverId of agent.mcpServerIds) {
    const server = await storage.read<McpServer>('mcpServers', serverId);
    if (server && server.enabled) {
      const tools = await mcpClientManager.connect(server);
      server.availableTools = tools;
      mcpServers.push(server);
    }
  }
  return mcpServers;
}
```

### Tool Execution During Steps

Tools are executed during agent runs:

1. Agent requests tool call
2. System routes to appropriate MCP server
3. Tool executes and returns result
4. Result fed back to agent for next response

### Error Handling for Tool Calls

Tool call results include error handling:

```typescript
interface ToolCall {
  id: string;
  toolName: string;
  serverId: string;
  serverName: string;
  input: Record<string, unknown>;
  output?: string;
  error?: string;
  durationMs?: number;
}
```

## Progress & Streaming

### Real-Time Updates via IPC

Progress updates are emitted throughout execution:

```typescript
interface WorkflowProgress {
  executionId: string;
  status: 'running' | 'paused' | 'completed' | 'failed';
  currentStepIndex: number;
  totalSteps: number;
  currentStepName: string;
  stepResults: WorkflowStepResult[];
  pauseReason?: string;
  pauseContext?: { stepId: string; error: string; previousAttempts: StepRetryAttempt[] };
  error?: string;
  streamingContent?: string;
  streamingRole?: 'user' | 'assistant';
}
```

### Streaming Content Display

The progress callback receives streaming content during agent execution:

```typescript
onProgress({
  ...this.buildProgress(execution, workflow),
  streamingContent: content,
  streamingRole: role,  // 'user' or 'assistant'
});
```

### UI Feedback Loop

The renderer receives progress updates and can:

- Display current step status
- Show streaming output in real-time
- Present pause dialogs for user input
- Update step result displays as they complete

## Data Flow Diagram

```
┌──────────────────────────────────────────────────────────────────────────┐
│                           WORKFLOW EXECUTION                              │
└──────────────────────────────────────────────────────────────────────────┘

┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│  Workflow   │     │   Agent     │     │ MCP Servers │
│ Definition  │     │ Definition  │     │   (Tools)   │
└──────┬──────┘     └──────┬──────┘     └──────┬──────┘
       │                   │                   │
       └─────────┬─────────┴─────────┬─────────┘
                 ▼                   ▼
         ┌───────────────────────────────────┐
         │         WorkflowRunner            │
         │   • Load entities                 │
         │   • Initialize execution          │
         │   • Connect MCP servers           │
         └───────────────┬───────────────────┘
                         │
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
   ┌─────────┐     ┌─────────┐     ┌─────────┐
   │ Step 1  │────▶│ Step 2  │────▶│ Step N  │
   └────┬────┘     └────┬────┘     └────┬────┘
        │               │               │
        ▼               ▼               ▼
   ┌─────────────────────────────────────────┐
   │           WorkflowContext               │
   │  • outputs: { stepId → output }         │
   │  • variables: { stepId → { var → val }} │
   │  • userInputs: { stepId → input }       │
   └─────────────────────────────────────────┘
                         │
                         ▼
         ┌───────────────────────────────────┐
         │      Variable Resolution          │
         │  {{step[0].output}} → "..."       │
         │  {{steps.name.var}} → "..."       │
         └───────────────────────────────────┘
                         │
                         ▼
         ┌───────────────────────────────────┐
         │         Judge (optional)          │
         │  • Evaluate final output          │
         │  • Score workflow result          │
         └───────────────────────────────────┘
                         │
                         ▼
         ┌───────────────────────────────────┐
         │      Final WorkflowExecution      │
         │  • status: completed/failed       │
         │  • finalOutput                    │
         │  • judgeResult                    │
         └───────────────────────────────────┘
```

### Variable Resolution Flow

```
Step Prompt (with variables)
         │
         ▼
┌─────────────────────────────────────┐
│      resolveVariables()             │
│                                     │
│  1. Build stepName → stepId map     │
│  2. Build stepIndex → stepId map    │
│                                     │
│  3. Replace {{step[N].output}}      │
│  4. Replace {{step[N].variable}}    │
│  5. Replace {{steps.name.output}}   │
│  6. Replace {{steps.name.variable}} │
│  7. Replace {{context.user_input}}  │
│                                     │
│  8. Add retry context (if retrying) │
└─────────────────────────────────────┘
         │
         ▼
   Resolved Prompt
         │
         ▼
   Agent Execution
         │
         ▼
┌─────────────────────────────────────┐
│      extractVariables()             │
│                                     │
│  1. Find JSON block in output       │
│  2. For each variable:              │
│     • full_output: clean output     │
│     • json_path: traverse JSON      │
│     • regex: match pattern          │
└─────────────────────────────────────┘
         │
         ▼
   context.variables[stepId] updated
```

## Key Types Reference

### WorkflowStepResult

Tracks the result of executing a single step:

```typescript
interface WorkflowStepResult {
  stepId: string;
  stepName: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'paused';
  resolvedPrompt: string;
  output: string;
  extractedVariables: Record<string, string>;
  toolCalls?: ToolCall[];
  attemptNumber: number;
  retryHistory?: StepRetryAttempt[];
  conversationHistory?: ConversationTurn[];
  error?: string;
  latencyMs: number;
  tokenUsage?: TokenUsage;
}
```

### StepRetryAttempt

Records each retry attempt for debugging:

```typescript
interface StepRetryAttempt {
  attemptNumber: number;
  output: string;
  error?: string;
  timestamp: string;
}
```

### ConversationTurn

Tracks multi-turn conversation within a step:

```typescript
interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}
```

### TokenUsage

Tracks token consumption:

```typescript
interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}
```

## Related Files

| File | Purpose |
|------|---------|
| `src/main/workflows/runner.ts` | Main execution orchestration |
| `src/main/workflows/variables.ts` | Variable resolution and extraction |
| `src/main/workflows/context.ts` | Prompt building and context summaries |
| `src/main/judges/runner.ts` | Judge evaluation for workflows |
| `src/shared/types.ts` | Type definitions |
