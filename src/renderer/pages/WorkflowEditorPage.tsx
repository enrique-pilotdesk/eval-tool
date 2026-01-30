import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, GripVertical, ChevronDown, ChevronUp, Play, Loader2, Plus, Trash2, Clock, Check, AlertCircle, Pause, ExternalLink } from 'lucide-react';
import type { Workflow, WorkflowStep, WorkflowExecution, Agent, Judge, StepRetryPolicy, WorkflowVariable } from '@shared/types';
import { Badge, Button, Select } from '../components/ui';

const RETRY_MODES = [
  { value: 'skip', label: 'Skip (Recommended)', description: 'Skip step on error, continue workflow' },
  { value: 'auto-retry-with-context', label: 'Auto Retry', description: 'Retry with error context' },
  { value: 'pause-and-prompt', label: 'Pause & Prompt', description: 'Pause for user input' },
  { value: 'fail-fast', label: 'Fail Fast', description: 'Stop entire workflow on error' },
];

const EXTRACTION_METHODS = [
  { value: 'full_output', label: 'Full Output' },
  { value: 'json_path', label: 'JSON Path' },
  { value: 'regex', label: 'Regex' },
];

export default function WorkflowEditorPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isNew = id === 'new';

  const [loading, setLoading] = useState(!isNew);
  const [decomposing, setDecomposing] = useState(false);

  // Workflow fields
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [originalTask, setOriginalTask] = useState('');
  const [decompositionAgentId, setDecompositionAgentId] = useState('');
  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [judgeId, setJudgeId] = useState('');
  const [expectedOutcome, setExpectedOutcome] = useState('');
  const [tags, setTags] = useState<string[]>([]);

  // State for expanded steps
  const [expandedSteps, setExpandedSteps] = useState<Set<string>>(new Set());

  // Data for dropdowns
  const [agents, setAgents] = useState<Agent[]>([]);
  const [judges, setJudges] = useState<Judge[]>([]);

  // Existing workflow
  const [existingWorkflow, setExistingWorkflow] = useState<Workflow | null>(null);

  // Executions for this workflow
  const [executions, setExecutions] = useState<WorkflowExecution[]>([]);

  // Drag state
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);

  useEffect(() => {
    loadData();
    if (!isNew && id) {
      loadWorkflow(id);
    }
  }, [id, isNew]);

  async function loadData() {
    try {
      const [agentList, judgeList] = await Promise.all([
        window.electronAPI.storage.list<Agent>('agents'),
        window.electronAPI.storage.list<Judge>('judges'),
      ]);
      setAgents(agentList);
      setJudges(judgeList);
      if (isNew && agentList.length > 0) {
        setDecompositionAgentId(agentList[0].id);
      }
    } catch (error) {
      console.error('Failed to load data:', error);
    }
  }

  async function loadWorkflow(workflowId: string) {
    try {
      const workflow = await window.electronAPI.storage.read<Workflow>('workflows', workflowId);
      if (workflow) {
        setExistingWorkflow(workflow);
        setName(workflow.name);
        setDescription(workflow.description || '');
        setOriginalTask(workflow.originalTask);
        setDecompositionAgentId(workflow.decompositionAgentId);
        setSteps(workflow.steps);
        setJudgeId(workflow.judgeId || '');
        setExpectedOutcome(workflow.expectedOutcome || '');
        setTags(workflow.tags);
        // Keep steps collapsed by default
        setExpandedSteps(new Set());
        // Load executions for this workflow
        await loadExecutions(workflowId);
      }
    } catch (error) {
      console.error('Failed to load workflow:', error);
    } finally {
      setLoading(false);
    }
  }

  async function loadExecutions(workflowId: string) {
    try {
      const allExecutions = await window.electronAPI.storage.list<WorkflowExecution>('workflowExecutions');
      const workflowExecutions = allExecutions
        .filter(e => e.workflowId === workflowId)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setExecutions(workflowExecutions);
    } catch (error) {
      console.error('Failed to load executions:', error);
    }
  }

  async function handleDecompose() {
    if (!originalTask.trim() || !decompositionAgentId) return;

    // First save the workflow to get an ID
    const workflowId = existingWorkflow?.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const workflow: Workflow = {
      id: workflowId,
      name: name.trim() || 'Untitled Workflow',
      description: description.trim() || undefined,
      originalTask: originalTask.trim(),
      decompositionAgentId,
      steps: [],
      decompositionStatus: 'pending',
      judgeId: judgeId || undefined,
      expectedOutcome: expectedOutcome.trim() || undefined,
      tags,
      createdAt: existingWorkflow?.createdAt || now,
      updatedAt: now,
    };

    await window.electronAPI.storage.write('workflows', workflow);
    setExistingWorkflow(workflow);

    setDecomposing(true);
    try {
      const result = await window.electronAPI.workflow.decompose(workflowId);
      if (result.success && result.steps) {
        setSteps(result.steps);
        // Keep steps collapsed by default
        setExpandedSteps(new Set());
        // Reload to get updated status
        await loadWorkflow(workflowId);
      } else {
        alert(`Decomposition failed: ${result.error}`);
      }
    } catch (error) {
      console.error('Decomposition failed:', error);
      alert(`Decomposition failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setDecomposing(false);
    }
  }

  async function handleSave() {
    const now = new Date().toISOString();
    const workflow: Workflow = {
      id: existingWorkflow?.id || crypto.randomUUID(),
      name: name.trim() || 'Untitled Workflow',
      description: description.trim() || undefined,
      originalTask: originalTask.trim(),
      decompositionAgentId,
      steps,
      decompositionStatus: existingWorkflow?.decompositionStatus || (steps.length > 0 ? 'completed' : 'pending'),
      decompositionError: existingWorkflow?.decompositionError,
      judgeId: judgeId || undefined,
      expectedOutcome: expectedOutcome.trim() || undefined,
      tags,
      createdAt: existingWorkflow?.createdAt || now,
      updatedAt: now,
    };

    await window.electronAPI.storage.write('workflows', workflow);
    navigate('/workflows');
  }

  async function handleDelete() {
    if (existingWorkflow && confirm('Are you sure you want to delete this workflow?')) {
      await window.electronAPI.storage.delete('workflows', existingWorkflow.id);
      navigate('/workflows');
    }
  }

  async function handleCreateExecution() {
    if (!existingWorkflow || steps.length === 0) return;

    const now = new Date().toISOString();
    const execution: WorkflowExecution = {
      id: crypto.randomUUID(),
      workflowId: existingWorkflow.id,
      name: `${existingWorkflow.name} - ${new Date().toLocaleString()}`,
      status: 'pending',
      currentStepIndex: 0,
      stepResults: steps.map((step) => ({
        stepId: step.id,
        stepName: step.name,
        status: 'pending',
        resolvedPrompt: '',
        output: '',
        extractedVariables: {},
        attemptNumber: 0,
        latencyMs: 0,
      })),
      context: {
        variables: {},
        outputs: {},
        userInputs: {},
      },
      createdAt: now,
    };

    await window.electronAPI.storage.write('workflowExecutions', execution);
    navigate(`/workflow-executions/${execution.id}`);
  }

  function handleCancel() {
    navigate('/workflows');
  }

  function toggleStepExpanded(stepId: string) {
    setExpandedSteps((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(stepId)) {
        newSet.delete(stepId);
      } else {
        newSet.add(stepId);
      }
      return newSet;
    });
  }

  function updateStep(stepId: string, updates: Partial<WorkflowStep>) {
    setSteps((prev) =>
      prev.map((step) => (step.id === stepId ? { ...step, ...updates } : step))
    );
  }

  function updateStepRetryPolicy(stepId: string, updates: Partial<StepRetryPolicy>) {
    setSteps((prev) =>
      prev.map((step) =>
        step.id === stepId
          ? { ...step, retryPolicy: { ...step.retryPolicy, ...updates } }
          : step
      )
    );
  }

  function addOutputVariable(stepId: string) {
    setSteps((prev) =>
      prev.map((step) => {
        if (step.id === stepId) {
          const variables = step.outputVariables || [];
          const newVar: WorkflowVariable = {
            name: `var_${variables.length + 1}`,
            extractionMethod: 'full_output',
          };
          return { ...step, outputVariables: [...variables, newVar] };
        }
        return step;
      })
    );
  }

  function updateOutputVariable(stepId: string, varIndex: number, updates: Partial<WorkflowVariable>) {
    setSteps((prev) =>
      prev.map((step) => {
        if (step.id === stepId && step.outputVariables) {
          const newVars = [...step.outputVariables];
          newVars[varIndex] = { ...newVars[varIndex], ...updates };
          return { ...step, outputVariables: newVars };
        }
        return step;
      })
    );
  }

  function removeOutputVariable(stepId: string, varIndex: number) {
    setSteps((prev) =>
      prev.map((step) => {
        if (step.id === stepId && step.outputVariables) {
          const newVars = step.outputVariables.filter((_, i) => i !== varIndex);
          return { ...step, outputVariables: newVars };
        }
        return step;
      })
    );
  }

  function addStep() {
    const newStep: WorkflowStep = {
      id: crypto.randomUUID(),
      name: `Step ${steps.length + 1}`,
      prompt: '',
      retryPolicy: { mode: 'skip' },
      order: steps.length,
    };
    setSteps([...steps, newStep]);
    setExpandedSteps((prev) => new Set([...prev, newStep.id]));
  }

  function removeStep(stepId: string) {
    setSteps((prev) => prev.filter((s) => s.id !== stepId).map((s, i) => ({ ...s, order: i })));
  }

  // Drag and drop handlers
  function handleDragStart(index: number) {
    setDraggedIndex(index);
  }

  function handleDragOver(e: React.DragEvent, index: number) {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;

    const newSteps = [...steps];
    const draggedStep = newSteps[draggedIndex];
    newSteps.splice(draggedIndex, 1);
    newSteps.splice(index, 0, draggedStep);

    // Update order values
    newSteps.forEach((step, i) => {
      step.order = i;
    });

    setSteps(newSteps);
    setDraggedIndex(index);
  }

  function handleDragEnd() {
    setDraggedIndex(null);
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <div className="page-header-left">
            <Button variant="secondary" className="btn-back" onClick={handleCancel}>
              <ArrowLeft size={16} />
              Back
            </Button>
            <h1 className="page-title">Loading...</h1>
          </div>
        </header>
        <div className="page-content">
          <p>Loading workflow...</p>
        </div>
      </>
    );
  }

  return (
    <>
      <header className="page-header">
        <div className="page-header-left">
          <Button variant="secondary" className="btn-back" onClick={handleCancel}>
            <ArrowLeft size={16} />
            Back
          </Button>
          <h1 className="page-title">{isNew ? 'New Workflow' : 'Edit Workflow'}</h1>
        </div>
        <div className="page-actions">
          {!isNew && existingWorkflow && steps.length > 0 && (
            <Button variant="success" onClick={handleCreateExecution}>
              <Play size={16} />
              Run
            </Button>
          )}
          {!isNew && existingWorkflow && (
            <Button variant="danger" onClick={handleDelete}>
              Delete
            </Button>
          )}
          <Button variant="primary" onClick={handleSave}>
            Save
          </Button>
        </div>
      </header>
      <div className="page-content">
        <div className="editor-page-form">
          {/* Basic Info Section */}
          <div className="form-section">
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Name</label>
                <input
                  type="text"
                  className="form-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="My Workflow"
                />
              </div>
              <div className="form-group">
                <label className="form-label">Description</label>
                <input
                  type="text"
                  className="form-input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional description"
                />
              </div>
            </div>
          </div>

          {/* Task Definition Section */}
          <div className="form-section">
            <div className="form-group">
              <label className="form-label">Task Definition</label>
              <textarea
                className="form-textarea form-textarea-large"
                value={originalTask}
                onChange={(e) => setOriginalTask(e.target.value)}
                placeholder="Describe the task you want to accomplish in natural language. For example:&#10;&#10;Research the latest developments in AI safety, summarize the key findings, and draft an email to share with the team."
                rows={6}
              />
              <p className="form-hint">Describe the complete task. The AI will decompose this into executable steps.</p>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Decomposition Agent</label>
                <Select
                  value={decompositionAgentId}
                  onChange={(e) => setDecompositionAgentId(e.target.value)}
                >
                  <option value="">Select an agent...</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </Select>
                <p className="form-hint">This agent will decompose the task and execute steps (unless overridden per step)</p>
              </div>
              <div className="form-group form-group-button">
                <Button
                  variant="secondary"
                  onClick={handleDecompose}
                  disabled={!originalTask.trim() || !decompositionAgentId || decomposing}
                >
                  {decomposing ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Decomposing...
                    </>
                  ) : (
                    'Decompose Task'
                  )}
                </Button>
              </div>
            </div>
          </div>

          {/* Steps Section */}
          <div className="form-section">
            <div className="section-header">
              <h3 className="section-title">Steps ({steps.length})</h3>
              <Button variant="secondary" size="sm" onClick={addStep}>
                <Plus size={14} />
                Add Step
              </Button>
            </div>

            {steps.length === 0 ? (
              <div className="empty-steps">
                <p>No steps defined. Enter a task and click "Decompose Task" to automatically generate steps, or add steps manually.</p>
              </div>
            ) : (
              <div className="steps-list">
                {steps.map((step, index) => (
                  <div
                    key={step.id}
                    className={`step-item ${draggedIndex === index ? 'dragging' : ''}`}
                    draggable
                    onDragStart={() => handleDragStart(index)}
                    onDragOver={(e) => handleDragOver(e, index)}
                    onDragEnd={handleDragEnd}
                  >
                    <div className="step-header" onClick={() => toggleStepExpanded(step.id)}>
                      <div className="step-drag-handle">
                        <GripVertical size={16} />
                      </div>
                      <span className="step-number">{index + 1}</span>
                      <span className="step-name">{step.name || 'Untitled Step'}</span>
                      <div className="step-header-actions">
                        <Button
                          icon
                          onClick={(e) => {
                            e.stopPropagation();
                            removeStep(step.id);
                          }}
                          title="Remove step"
                        >
                          <Trash2 size={14} />
                        </Button>
                        {expandedSteps.has(step.id) ? (
                          <ChevronUp size={18} />
                        ) : (
                          <ChevronDown size={18} />
                        )}
                      </div>
                    </div>

                    {expandedSteps.has(step.id) && (
                      <div className="step-content">
                        <div className="form-row">
                          <div className="form-group">
                            <label className="form-label">Step Name</label>
                            <input
                              type="text"
                              className="form-input"
                              value={step.name}
                              onChange={(e) => updateStep(step.id, { name: e.target.value })}
                              placeholder="Step name"
                            />
                          </div>
                          <div className="form-group">
                            <label className="form-label">Agent Override (optional)</label>
                            <Select
                              value={step.agentId || ''}
                              onChange={(e) => updateStep(step.id, { agentId: e.target.value || undefined })}
                            >
                              <option value="">Use default agent</option>
                              {agents.map((agent) => (
                                <option key={agent.id} value={agent.id}>
                                  {agent.name}
                                </option>
                              ))}
                            </Select>
                          </div>
                        </div>

                        <div className="form-group">
                          <label className="form-label">Prompt</label>
                          <textarea
                            className="form-textarea"
                            value={step.prompt}
                            onChange={(e) => updateStep(step.id, { prompt: e.target.value })}
                            placeholder="Enter the prompt for this step. Use {{step[N].output}} or {{step[N].variable_name}} to reference previous step outputs."
                            rows={4}
                          />
                          <p className="form-hint">
                            Use {'{{step[0].output}}'} for full output from step 1, or {'{{step[0].variable_name}}'} for extracted variables.
                          </p>
                        </div>

                        <div className="form-group">
                          <label className="form-label">Expected Output Description</label>
                          <input
                            type="text"
                            className="form-input"
                            value={step.expectedOutputDescription || ''}
                            onChange={(e) => updateStep(step.id, { expectedOutputDescription: e.target.value || undefined })}
                            placeholder="Describe what this step should produce"
                          />
                        </div>

                        {/* Retry Policy */}
                        <div className="form-row">
                          <div className="form-group">
                            <label className="form-label">On Error</label>
                            <Select
                              value={step.retryPolicy.mode}
                              onChange={(e) => updateStepRetryPolicy(step.id, { mode: e.target.value as StepRetryPolicy['mode'] })}
                            >
                              {RETRY_MODES.map((mode) => (
                                <option key={mode.value} value={mode.value}>
                                  {mode.label} - {mode.description}
                                </option>
                              ))}
                            </Select>
                          </div>
                          {(step.retryPolicy.mode === 'auto-retry-with-context') && (
                            <div className="form-group">
                              <label className="form-label">Max Retries</label>
                              <input
                                type="number"
                                className="form-input"
                                value={step.retryPolicy.maxRetries || 1}
                                onChange={(e) => updateStepRetryPolicy(step.id, { maxRetries: parseInt(e.target.value) || 1 })}
                                min={1}
                                max={5}
                              />
                            </div>
                          )}
                        </div>

                        {/* Output Variables */}
                        <div className="form-group">
                          <div className="output-vars-header">
                            <label className="form-label">Output Variables</label>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => addOutputVariable(step.id)}
                            >
                              <Plus size={12} />
                              Add Variable
                            </Button>
                          </div>
                          {step.outputVariables && step.outputVariables.length > 0 ? (
                            <div className="output-vars-list">
                              {step.outputVariables.map((variable, varIndex) => (
                                <div key={varIndex} className="output-var-item">
                                  <input
                                    type="text"
                                    className="form-input form-input-sm"
                                    value={variable.name}
                                    onChange={(e) => updateOutputVariable(step.id, varIndex, { name: e.target.value })}
                                    placeholder="Variable name"
                                  />
                                  <Select
                                    className="form-select-sm"
                                    value={variable.extractionMethod}
                                    onChange={(e) => updateOutputVariable(step.id, varIndex, { extractionMethod: e.target.value as WorkflowVariable['extractionMethod'] })}
                                  >
                                    {EXTRACTION_METHODS.map((method) => (
                                      <option key={method.value} value={method.value}>
                                        {method.label}
                                      </option>
                                    ))}
                                  </Select>
                                  {variable.extractionMethod !== 'full_output' && (
                                    <input
                                      type="text"
                                      className="form-input form-input-sm"
                                      value={variable.extractionPattern || ''}
                                      onChange={(e) => updateOutputVariable(step.id, varIndex, { extractionPattern: e.target.value })}
                                      placeholder={variable.extractionMethod === 'json_path' ? 'e.g., data.items[0].id' : 'e.g., id: (\\d+)'}
                                    />
                                  )}
                                  <Button
                                    icon
                                    onClick={() => removeOutputVariable(step.id, varIndex)}
                                    title="Remove variable"
                                  >
                                    <Trash2 size={14} />
                                  </Button>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="form-hint">No output variables defined. Full output is always available as {'{{step[N].output}}'}.</p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Evaluation Section */}
          <div className="form-section">
            <h3 className="section-title">Evaluation (Optional)</h3>
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Judge</label>
                <Select
                  value={judgeId}
                  onChange={(e) => setJudgeId(e.target.value)}
                >
                  <option value="">No judge - manual review</option>
                  {judges.map((judge) => (
                    <option key={judge.id} value={judge.id}>
                      {judge.name}
                    </option>
                  ))}
                </Select>
                <p className="form-hint">Optionally evaluate the final output with a judge</p>
              </div>
              <div className="form-group">
                <label className="form-label">Expected Outcome</label>
                <input
                  type="text"
                  className="form-input"
                  value={expectedOutcome}
                  onChange={(e) => setExpectedOutcome(e.target.value)}
                  placeholder="Describe the expected outcome"
                />
                <p className="form-hint">Used by the judge to evaluate the workflow result</p>
              </div>
            </div>
          </div>

          {/* Executions Section */}
          {!isNew && executions.length > 0 && (
            <div className="form-section">
              <h3 className="section-title">Executions ({executions.length})</h3>
              <div className="executions-list">
                {executions.map((exec) => (
                  <div
                    key={exec.id}
                    className="execution-item"
                    onClick={() => navigate(`/workflow-executions/${exec.id}`)}
                  >
                    <div className="execution-item-status">
                      {exec.status === 'completed' && <Check size={16} className="status-icon-success" />}
                      {exec.status === 'failed' && <AlertCircle size={16} className="status-icon-error" />}
                      {exec.status === 'running' && <Loader2 size={16} className="status-icon-running animate-spin" />}
                      {exec.status === 'paused' && <Pause size={16} className="status-icon-paused" />}
                      {exec.status === 'pending' && <Clock size={16} className="status-icon-pending" />}
                    </div>
                    <div className="execution-item-info">
                      <div className="execution-item-name">{exec.name}</div>
                      <div className="execution-item-meta">
                        <Badge
                          variant={
                            exec.status === 'completed' ? 'success' :
                            exec.status === 'failed' ? 'error' :
                            exec.status === 'running' ? 'warning' :
                            exec.status === 'paused' ? 'info' : 'neutral'
                          }
                          size="sm"
                        >
                          {exec.status}
                        </Badge>
                        <span className="execution-item-date">
                          {new Date(exec.createdAt).toLocaleDateString()} {new Date(exec.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        {exec.runs && exec.runs.length > 0 && (
                          <span className="execution-item-runs">{exec.runs.length + 1} runs</span>
                        )}
                      </div>
                    </div>
                    <div className="execution-item-action">
                      <ExternalLink size={14} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
