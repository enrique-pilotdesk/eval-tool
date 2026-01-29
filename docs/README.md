# EvalTool

An Electron desktop application for testing and evaluating AI agents.

## Overview

EvalTool allows you to systematically test AI agents by:

1. **Defining Agents** - Configure agents with specific models, tools, skills, and system prompts
2. **Creating Test Suites** - Build lists of prompts to run through your agents
3. **Running Evaluations** - Execute prompts against agents and collect responses
4. **Judging Results** - Use judge agents to evaluate whether responses meet expectations

## Documentation

- [Architecture](./architecture.md) - System design and technical decisions
- [Data Model](./data-model.md) - Data structures and storage format
- [User Guide](./user-guide.md) - How to use the application

## Data Storage

All data is stored locally in `~/Documents/EvalTool/`:

```
~/Documents/EvalTool/
├── agents/          # Agent configurations
├── test-suites/     # Collections of test prompts
├── evaluations/     # Evaluation run results
└── judges/          # Judge agent configurations
```
