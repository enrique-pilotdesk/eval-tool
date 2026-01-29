# Architecture

## Technology Stack

- **Electron** - Cross-platform desktop application
- **Frontend** - React with TypeScript
- **Storage** - JSON files in `~/Documents/EvalTool/`
- **IPC** - Electron's inter-process communication for main/renderer separation

## Application Structure

```
src/
├── main/                 # Electron main process
│   ├── index.ts          # Main entry point
│   ├── ipc/              # IPC handlers
│   └── services/         # Core services
│       ├── storage.ts    # File system operations
│       ├── agent.ts      # Agent execution
│       └── judge.ts      # Judge execution
│
├── renderer/             # Electron renderer (React)
│   ├── App.tsx
│   ├── components/
│   ├── pages/
│   │   ├── Agents/       # Agent configuration UI
│   │   ├── TestSuites/   # Test suite management
│   │   ├── Evaluations/  # Run and view evaluations
│   │   └── Judges/       # Judge configuration UI
│   └── hooks/
│
└── shared/               # Shared types and utilities
    └── types.ts
```

## Core Concepts

### Agent

An agent represents an AI configuration to be tested. It includes:

- **Model** - The LLM to use (e.g., claude-sonnet-4-20250514, gpt-4)
- **System Prompt** - Instructions for the agent
- **Tools** - Available tools/functions the agent can use
- **Skills** - Pre-defined capabilities or behaviors
- **Parameters** - Temperature, max tokens, etc.

### Test Suite

A collection of test cases (prompts) to run against an agent:

- **Name** - Descriptive name for the suite
- **Description** - What this suite tests
- **Prompts** - List of test prompts, each with:
  - Input prompt text
  - Optional expected behavior/output hints
  - Tags for categorization

### Evaluation

A single run of a test suite against an agent:

- **Agent** - Which agent was tested
- **Test Suite** - Which prompts were used
- **Results** - Array of prompt/response pairs
- **Timestamp** - When the evaluation ran
- **Status** - Pending, running, completed, failed

### Judge

A specialized agent that evaluates responses:

- **Model** - The LLM to use for judging
- **System Prompt** - Judging criteria and instructions
- **Scoring Method** - Binary pass/fail, numeric score, or rubric-based
- **Output Format** - How the judge reports results

## Data Flow

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│   Agent     │     │ Test Suite  │     │   Judge     │
│ Definition  │     │  (Prompts)  │     │ Definition  │
└──────┬──────┘     └──────┬──────┘     └──────┬──────┘
       │                   │                   │
       └─────────┬─────────┘                   │
                 ▼                             │
         ┌───────────────┐                     │
         │  Evaluation   │                     │
         │     Run       │                     │
         └───────┬───────┘                     │
                 │                             │
                 ▼                             │
         ┌───────────────┐                     │
         │   Responses   │◄────────────────────┘
         │   + Scores    │
         └───────────────┘
```

## Security Considerations

- API keys stored securely (system keychain or encrypted)
- All data stored locally, no cloud sync by default
- Sandboxed tool execution for agent tools
