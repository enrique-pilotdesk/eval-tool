# EvalTool

A desktop application for testing and evaluating AI agents. Run test suites against agents, judge responses, and execute multi-step workflows.

## Features

- **Agent Configuration** - Define agents with models, system prompts, tools, and MCP servers
- **Test Suites** - Create collections of prompts to test your agents
- **Evaluations** - Run test suites against agents and collect results
- **Judges** - Use AI judges to score responses (binary, numeric, or rubric-based)
- **Workflows** - Execute multi-step tasks with variable passing between steps
- **Playground** - Interactive chat interface for testing agents
- **MCP Integration** - Connect to Model Context Protocol servers for tool access

## Tech Stack

- **Electron** - Cross-platform desktop app
- **React** - Frontend UI
- **TypeScript** - Type safety throughout
- **AI SDK** - Unified interface for Anthropic, OpenAI, and Google models
- **MCP SDK** - Model Context Protocol integration

## Getting Started

### Prerequisites

- Node.js 18+
- npm or yarn

### Installation

```bash
npm install
```

### Development

```bash
npm start
```

### Build

```bash
npm run build
```

## Project Structure

```
src/
├── main/                    # Electron main process
│   ├── ai/                  # AI provider abstraction
│   ├── evaluations/         # Evaluation runner
│   ├── judges/              # Judge execution
│   ├── workflows/           # Workflow execution system
│   ├── tools/               # Tool definitions
│   ├── storage.ts           # JSON file storage
│   ├── settings.ts          # App settings
│   └── mcpClient.ts         # MCP server connections
│
├── renderer/                # React frontend
│   ├── components/          # Reusable UI components
│   ├── pages/               # Route pages
│   └── hooks/               # React hooks
│
├── shared/                  # Shared types
│   └── types.ts
│
└── preload.ts               # Electron preload script
```

## Data Storage

All data is stored locally as JSON files. Default location:

- **macOS**: `~/Library/Application Support/EvalTool/`
- **Windows**: `%APPDATA%/EvalTool/`
- **Linux**: `~/.config/EvalTool/`

```
EvalTool/
├── agents/              # Agent configurations
├── test-suites/         # Test prompt collections
├── evaluations/         # Evaluation results
├── judges/              # Judge configurations
├── workflows/           # Workflow definitions
├── workflowExecutions/  # Workflow run history
├── mcpServers/          # MCP server configs
├── chatSessions/        # Playground sessions
└── settings.json        # App settings
```

You can change the data location in Settings.

## Documentation

- [Workflow Execution](./docs/workflow-execution.md) - Multi-step workflow system

## Supported Providers

| Provider | Models |
|----------|--------|
| Anthropic | Claude Opus, Sonnet, Haiku |
| OpenAI | GPT-4, GPT-4 Turbo, GPT-3.5 |
| Google | Gemini Pro, Gemini Flash |

## License

MIT
