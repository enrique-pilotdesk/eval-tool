# User Guide

## Getting Started

### Installation

1. Download EvalTool for your platform
2. Install and launch the application
3. Configure your API keys in Settings

### Quick Start

1. **Create an Agent** - Define the AI agent you want to test
2. **Create a Test Suite** - Add prompts to test your agent
3. **Run an Evaluation** - Execute the test suite against your agent
4. **Create a Judge** - Define criteria for evaluating responses
5. **Review Results** - Analyze how your agent performed

---

## Agents

Agents represent the AI configurations you want to test.

### Creating an Agent

1. Navigate to **Agents** in the sidebar
2. Click **New Agent**
3. Configure the agent:
   - **Name**: A descriptive name (e.g., "Customer Support Bot v2")
   - **Model**: Select provider and model
   - **System Prompt**: The instructions for your agent
   - **Tools**: Add any tools the agent can use
   - **Parameters**: Adjust temperature, max tokens, etc.

### Agent Configuration

#### Model Selection

| Provider | Available Models |
|----------|-----------------|
| Anthropic | claude-opus-4-5-20251101, claude-sonnet-4-20250514, claude-haiku-3-5-20240307 |
| OpenAI | gpt-4, gpt-4-turbo, gpt-3.5-turbo |
| Custom | Any OpenAI-compatible endpoint |

#### Tools

Tools extend what your agent can do. Supported types:

- **Built-in**: Pre-defined tools (web search, calculator, etc.)
- **MCP**: Model Context Protocol servers
- **Custom**: Define your own tool schemas

#### Skills

Skills are reusable prompt components that give your agent specific capabilities:

```
Name: "Code Review"
Prompt: "When reviewing code, check for: security issues,
performance problems, code style, and provide specific
line-by-line feedback."
```

---

## Test Suites

Test suites are collections of prompts to run against your agents.

### Creating a Test Suite

1. Navigate to **Test Suites** in the sidebar
2. Click **New Test Suite**
3. Add a name and description
4. Add test prompts

### Test Prompts

Each prompt can include:

- **Input**: The actual prompt text
- **Expected Behavior**: Description of what the agent should do
- **Expected Output**: Specific output to match (optional)
- **Tags**: Categorize prompts (e.g., "edge-case", "happy-path")

### Example Test Suite

```
Name: Customer Support Basics
Description: Core scenarios for support agent testing

Prompts:
1. Input: "I want to cancel my subscription"
   Expected: Agent should ask for account details, show empathy,
             and explain cancellation process

2. Input: "Your product is terrible and I want a refund"
   Expected: Agent should remain professional, acknowledge
             frustration, and offer solutions

3. Input: "How do I reset my password?"
   Expected: Agent should provide clear step-by-step instructions
```

---

## Evaluations

Evaluations run your test suites against agents and collect results.

### Running an Evaluation

1. Navigate to **Evaluations** in the sidebar
2. Click **New Evaluation**
3. Select an **Agent** to test
4. Select a **Test Suite** to run
5. Optionally select a **Judge** for automated scoring
6. Click **Run**

### Viewing Results

After an evaluation completes, you can view:

- **Summary**: Pass/fail counts, average scores
- **Individual Results**: Each prompt with its response
- **Judge Feedback**: Reasoning for each score (if judge was used)

### Comparing Evaluations

Compare multiple evaluation runs to track agent improvements:

1. Select evaluations to compare
2. View side-by-side results
3. Identify regressions or improvements

---

## Judges

Judges are specialized agents that evaluate responses.

### Creating a Judge

1. Navigate to **Judges** in the sidebar
2. Click **New Judge**
3. Configure the judge:
   - **Name**: Descriptive name
   - **Model**: Usually a capable model like Claude Opus or GPT-4
   - **System Prompt**: Judging criteria and instructions
   - **Scoring Method**: Binary, numeric, or rubric

### Scoring Methods

#### Binary (Pass/Fail)

Simple pass or fail judgment:

```
System Prompt: "Evaluate if the response correctly addresses
the user's question. Output JSON: {\"passed\": true/false,
\"reasoning\": \"...\"}"
```

#### Numeric (0-100)

Score on a scale:

```
System Prompt: "Score the response from 0-100 based on:
- Accuracy (40 points)
- Helpfulness (30 points)
- Clarity (30 points)
Output JSON: {\"score\": N, \"reasoning\": \"...\"}"
```

#### Rubric-Based

Multiple criteria with weights:

```
Criteria:
- Accuracy (weight: 0.4): Is the information correct?
- Tone (weight: 0.3): Is the tone appropriate?
- Completeness (weight: 0.3): Does it fully answer the question?
```

### Judge Prompt Template

Judges receive context in this format:

```
## Original Prompt
{the test prompt}

## Expected Behavior
{expected behavior if provided}

## Agent Response
{the agent's response}

## Your Task
Evaluate this response according to your criteria.
```

---

## Settings

### API Keys

Configure API keys for different providers:

1. Go to **Settings** > **API Keys**
2. Add keys for Anthropic, OpenAI, or custom providers
3. Keys are stored securely in your system keychain

### Defaults

Set default configurations for new agents:

- Default model and provider
- Default temperature and max tokens

### UI Preferences

- **Theme**: Light, dark, or system
- **Compact Mode**: Reduce spacing for more content

---

## Keyboard Shortcuts

| Action | Shortcut |
|--------|----------|
| New Agent | `Cmd/Ctrl + Shift + A` |
| New Test Suite | `Cmd/Ctrl + Shift + T` |
| New Evaluation | `Cmd/Ctrl + Shift + E` |
| Run Evaluation | `Cmd/Ctrl + Enter` |
| Settings | `Cmd/Ctrl + ,` |

---

## Tips & Best Practices

### Writing Good Test Prompts

1. **Be specific**: Clear inputs lead to measurable outputs
2. **Include edge cases**: Test boundary conditions
3. **Vary complexity**: Mix simple and complex scenarios
4. **Use realistic data**: Mirror actual user inputs

### Effective Judges

1. **Clear criteria**: Define exactly what "good" means
2. **Consistent scoring**: Use objective, measurable criteria
3. **Explain reasoning**: Require judges to justify scores
4. **Test your judges**: Verify judges score consistently

### Iteration Workflow

1. Run initial evaluation to establish baseline
2. Identify problem areas from results
3. Adjust agent configuration
4. Re-run evaluation
5. Compare results to measure improvement
