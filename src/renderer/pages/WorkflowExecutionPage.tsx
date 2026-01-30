import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Play, Square, SkipForward, Check, Clock, AlertCircle, Pause, Loader2, Wrench, ChevronDown, ChevronRight, Braces } from 'lucide-react';
import { Badge, Button, Modal, Select } from '../components/ui';
import type { WorkflowExecution, Workflow, WorkflowProgress, WorkflowStepResult, ToolCall, ConversationTurn, WorkflowContext, JudgeResult } from '@shared/types';

// Represents either the current run or a historical run
interface DisplayRun {
  id: string;
  label: string;
  stepResults: WorkflowStepResult[];
  context: WorkflowContext;
  finalOutput?: string;
  judgeResult?: JudgeResult;
  startedAt?: string;
  completedAt?: string;
  isCurrent: boolean;
}

interface ConversationEntry {
  type: 'step-start' | 'step-end' | 'message' | 'tool-call';
  stepIndex: number;
  stepName: string;
  role?: 'user' | 'assistant';
  content?: string;
  timestamp?: string;
  status?: WorkflowStepResult['status'];
  toolCall?: ToolCall;
}

export default function WorkflowExecutionPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const conversationEndRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(true);
  const [execution, setExecution] = useState<WorkflowExecution | null>(null);
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [progress, setProgress] = useState<WorkflowProgress | null>(null);

  // Pause modal state
  const [showPauseModal, setShowPauseModal] = useState(false);
  const [userInput, setUserInput] = useState('');

  // Selected step for highlighting
  const [selectedStepIndex, setSelectedStepIndex] = useState<number | null>(null);

  // Streaming state
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [streamingRole, setStreamingRole] = useState<'user' | 'assistant' | null>(null);

  // Run history state
  const [selectedRunId, setSelectedRunId] = useState<string>('current');

  // Expanded steps state (collapsed by default)
  const [expandedSteps, setExpandedSteps] = useState<Set<number>>(new Set());

  // Expanded tool calls state
  const [expandedToolCalls, setExpandedToolCalls] = useState<Set<string>>(new Set());

  const loadData = useCallback(async () => {
    if (!id) return;

    try {
      const exec = await window.electronAPI.storage.read<WorkflowExecution>('workflowExecutions', id);
      if (exec) {
        setExecution(exec);
        const wf = await window.electronAPI.storage.read<Workflow>('workflows', exec.workflowId);
        setWorkflow(wf);

        if (exec.status === 'paused') {
          setShowPauseModal(true);
        }
      }
    } catch (error) {
      console.error('Failed to load execution:', error);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Subscribe to progress updates
  useEffect(() => {
    const unsubscribe = window.electronAPI.workflow.onProgress((prog) => {
      if (prog.executionId === id) {
        setProgress(prog);

        // Handle streaming content
        if (prog.streamingContent && prog.streamingRole) {
          setStreamingContent(prog.streamingContent);
          setStreamingRole(prog.streamingRole);
        } else {
          // Clear streaming when no streaming data
          if (streamingContent) {
            setStreamingContent('');
            setStreamingRole(null);
          }
        }

        setExecution((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            status: prog.status,
            currentStepIndex: prog.currentStepIndex,
            stepResults: prog.stepResults,
          };
        });

        if (prog.status === 'paused') {
          setShowPauseModal(true);
        } else {
          setShowPauseModal(false);
        }

        if (prog.status === 'completed' || prog.status === 'failed') {
          setStreamingContent('');
          setStreamingRole(null);
          loadData();
        }
      }
    });

    return unsubscribe;
  }, [id, loadData, streamingContent]);

  // Auto-scroll conversation to bottom
  useEffect(() => {
    conversationEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [execution?.stepResults]);

  async function handleRun() {
    if (!execution) return;
    await window.electronAPI.workflow.run(execution.id);
  }

  async function handleStop() {
    if (!execution) return;
    await window.electronAPI.workflow.stop(execution.id);
  }

  async function handleResume() {
    if (!execution || !userInput.trim()) return;
    setShowPauseModal(false);
    await window.electronAPI.workflow.resume(execution.id, userInput.trim());
    setUserInput('');
  }

  async function handleSkip() {
    if (!execution) return;
    setShowPauseModal(false);
    await window.electronAPI.workflow.skip(execution.id);
  }

  async function handleDelete() {
    if (execution && confirm('Are you sure you want to delete this execution?')) {
      await window.electronAPI.storage.delete('workflowExecutions', execution.id);
      navigate('/workflows');
    }
  }

  function handleBack() {
    if (workflow) {
      navigate(`/workflows/${workflow.id}`);
    } else {
      navigate('/workflows');
    }
  }

  function getStatusIcon(status: WorkflowStepResult['status'], size = 16) {
    switch (status) {
      case 'completed':
        return <Check size={size} className="status-icon status-icon-success" />;
      case 'running':
        return <Loader2 size={size} className="status-icon status-icon-running animate-spin" />;
      case 'failed':
        return <AlertCircle size={size} className="status-icon status-icon-error" />;
      case 'skipped':
        return <SkipForward size={size} className="status-icon status-icon-skipped" />;
      case 'paused':
        return <Pause size={size} className="status-icon status-icon-paused" />;
      default:
        return <Clock size={size} className="status-icon status-icon-pending" />;
    }
  }

  function formatRunDate(dateStr: string): string {
    const date = new Date(dateStr);
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function getAvailableRuns(exec: WorkflowExecution): DisplayRun[] {
    const runs: DisplayRun[] = [];

    // Add current run if it has results or is running
    if (exec.stepResults.some(r => r.status !== 'pending') || exec.status === 'running') {
      runs.push({
        id: 'current',
        label: 'Current' + (exec.completedAt ? ` — ${formatRunDate(exec.completedAt)}` : exec.status === 'running' ? ' — In progress' : ''),
        stepResults: exec.stepResults,
        context: exec.context,
        finalOutput: exec.finalOutput,
        judgeResult: exec.judgeResult,
        startedAt: exec.startedAt,
        completedAt: exec.completedAt,
        isCurrent: true,
      });
    }

    // Add historical runs (newest first)
    if (exec.runs && exec.runs.length > 0) {
      const historicalRuns = [...exec.runs].reverse();
      const totalRuns = historicalRuns.length;
      historicalRuns.forEach((run, index) => {
        runs.push({
          id: run.id,
          label: `Run ${totalRuns - index} — ${formatRunDate(run.completedAt)}`,
          stepResults: run.stepResults,
          context: run.context,
          finalOutput: run.finalOutput,
          judgeResult: run.judgeResult,
          startedAt: run.startedAt,
          completedAt: run.completedAt,
          isCurrent: false,
        });
      });
    }

    return runs;
  }

  function getSelectedRun(exec: WorkflowExecution): DisplayRun | null {
    const runs = getAvailableRuns(exec);
    return runs.find(r => r.id === selectedRunId) || runs[0] || null;
  }

  function toggleStepExpanded(stepIndex: number) {
    setExpandedSteps(prev => {
      const next = new Set(prev);
      if (next.has(stepIndex)) {
        next.delete(stepIndex);
      } else {
        next.add(stepIndex);
      }
      return next;
    });
  }

  function toggleToolCallExpanded(toolCallId: string) {
    setExpandedToolCalls(prev => {
      const next = new Set(prev);
      if (next.has(toolCallId)) {
        next.delete(toolCallId);
      } else {
        next.add(toolCallId);
      }
      return next;
    });
  }

  // Build unified conversation entries from all step results
  function buildConversationEntries(stepResults: WorkflowStepResult[]): ConversationEntry[] {
    if (!workflow) return [];

    const entries: ConversationEntry[] = [];

    stepResults.forEach((result, stepIndex) => {
      const step = workflow.steps[stepIndex];
      if (!step) return;

      // Skip pending steps with no activity
      if (result.status === 'pending' && !result.conversationHistory?.length) {
        return;
      }

      // Step start marker
      entries.push({
        type: 'step-start',
        stepIndex,
        stepName: step.name,
        status: result.status,
      });

      // Add conversation turns
      if (result.conversationHistory && result.conversationHistory.length > 0) {
        result.conversationHistory.forEach((turn: ConversationTurn) => {
          entries.push({
            type: 'message',
            stepIndex,
            stepName: step.name,
            role: turn.role,
            content: turn.content,
            timestamp: turn.timestamp,
          });
        });
      } else if (result.output || result.resolvedPrompt) {
        // Fallback for steps without conversation history
        if (result.resolvedPrompt) {
          entries.push({
            type: 'message',
            stepIndex,
            stepName: step.name,
            role: 'user',
            content: result.resolvedPrompt,
          });
        }
        if (result.output) {
          entries.push({
            type: 'message',
            stepIndex,
            stepName: step.name,
            role: 'assistant',
            content: result.output,
          });
        }
      }

      // Add tool calls if any
      if (result.toolCalls && result.toolCalls.length > 0) {
        result.toolCalls.forEach((toolCall) => {
          entries.push({
            type: 'tool-call',
            stepIndex,
            stepName: step.name,
            toolCall,
          });
        });
      }

      // Step end marker (only for completed/failed/skipped)
      if (result.status === 'completed' || result.status === 'failed' || result.status === 'skipped') {
        entries.push({
          type: 'step-end',
          stepIndex,
          stepName: step.name,
          status: result.status,
        });
      }
    });

    return entries;
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <div className="page-header-left">
            <Button variant="secondary" className="btn-back" onClick={handleBack}>
              <ArrowLeft size={16} />
              Back
            </Button>
            <h1 className="page-title">Loading...</h1>
          </div>
        </header>
        <div className="page-content">
          <p>Loading execution...</p>
        </div>
      </>
    );
  }

  if (!execution || !workflow) {
    return (
      <>
        <header className="page-header">
          <div className="page-header-left">
            <Button variant="secondary" className="btn-back" onClick={handleBack}>
              <ArrowLeft size={16} />
              Back
            </Button>
            <h1 className="page-title">Execution Not Found</h1>
          </div>
        </header>
        <div className="page-content">
          <p>The requested workflow execution could not be found.</p>
        </div>
      </>
    );
  }

  const isRunning = execution.status === 'running';
  const isPaused = execution.status === 'paused';
  const availableRuns = getAvailableRuns(execution);
  const selectedRun = getSelectedRun(execution);
  const displayStepResults = selectedRun?.stepResults || execution.stepResults;
  const conversationEntries = buildConversationEntries(displayStepResults);

  return (
    <>
      <header className="page-header">
        <div className="page-header-left">
          <Button variant="secondary" className="btn-back" onClick={handleBack}>
            <ArrowLeft size={16} />
            Back
          </Button>
          <h1 className="page-title">{execution.name}</h1>
          <Badge variant={
            execution.status === 'completed' ? 'success' :
            execution.status === 'failed' ? 'error' :
            execution.status === 'running' ? 'warning' :
            execution.status === 'paused' ? 'info' : 'neutral'
          }>
            {execution.status}
          </Badge>
          {availableRuns.length > 1 && (
            <Select
              className="form-select-sm run-selector"
              inline
              value={selectedRunId}
              onChange={(e) => setSelectedRunId(e.target.value)}
            >
              {availableRuns.map((run) => (
                <option key={run.id} value={run.id}>{run.label}</option>
              ))}
            </Select>
          )}
        </div>
        <div className="page-actions">
          {isRunning && (
            <Button variant="warning" onClick={handleStop}>
              <Square size={16} />
              Stop
            </Button>
          )}
          {!isRunning && !isPaused && (
            <Button variant="primary" onClick={handleRun}>
              <Play size={16} />
              {execution.stepResults.some((r) => r.status !== 'pending') ? 'Re-run' : 'Run'}
            </Button>
          )}
          <Button variant="danger" onClick={handleDelete}>
            Delete
          </Button>
        </div>
      </header>

      <div className="page-content workflow-execution-layout">
        {/* Left Panel - Step Diagram */}
        <div className="execution-steps-panel">
          <div className="steps-panel-header">
            <h3>Steps</h3>
            <span className="steps-progress">
              {execution.currentStepIndex + 1} / {workflow.steps.length}
            </span>
          </div>

          <div className="vertical-stepper">
            {workflow.steps.map((step, index) => {
              const result = displayStepResults[index];
              const isCurrent = index === execution.currentStepIndex && isRunning && selectedRun?.isCurrent;
              const isSelected = selectedStepIndex === index;

              return (
                <div
                  key={step.id}
                  className={`vertical-step ${result?.status || 'pending'} ${isCurrent ? 'current' : ''} ${isSelected ? 'selected' : ''}`}
                  onClick={() => setSelectedStepIndex(isSelected ? null : index)}
                >
                  <div className="step-connector-line" />
                  <div className="step-indicator">
                    {getStatusIcon(result?.status || 'pending', 18)}
                  </div>
                  <div className="step-info">
                    <div className="step-name">{step.name}</div>
                    <div className="step-meta">
                      {result?.latencyMs > 0 && (
                        <span className="step-latency">{result.latencyMs}ms</span>
                      )}
                      {result?.conversationHistory && result.conversationHistory.length > 2 && (
                        <span className="step-turns">{result.conversationHistory.length} turns</span>
                      )}
                      {result?.toolCalls && result.toolCalls.length > 0 && (
                        <span className="step-tools">{result.toolCalls.length} tools</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Final Output Summary */}
          {selectedRun?.finalOutput && (
            <div className="final-output-summary">
              <h4>Final Output</h4>
              <div className="final-output-preview">
                {selectedRun.finalOutput.substring(0, 200)}
                {selectedRun.finalOutput.length > 200 && '...'}
              </div>
            </div>
          )}

          {/* Judge Result */}
          {selectedRun?.judgeResult && (
            <div className="judge-result-summary">
              <h4>Judge Result</h4>
              <Badge variant={selectedRun.judgeResult.passed ? 'success' : 'error'}>
                {selectedRun.judgeResult.passed ? 'Pass' : 'Fail'}
                {selectedRun.judgeResult.score !== undefined && ` (${selectedRun.judgeResult.score})`}
              </Badge>
            </div>
          )}

          {/* Context Variables */}
          {selectedRun?.context?.variables && Object.keys(selectedRun.context.variables).length > 0 && (
            <div className="context-variables-summary">
              <h4>
                <Braces size={14} />
                Context Variables
              </h4>
              <div className="context-variables-list">
                {Object.entries(selectedRun.context.variables).map(([stepId, vars]) => {
                  const step = workflow.steps.find(s => s.id === stepId);
                  const stepName = step?.name || stepId;
                  return Object.entries(vars).map(([varName, value]) => (
                    <div key={`${stepId}-${varName}`} className="context-variable-item">
                      <span className="context-variable-name">{stepName}.{varName}</span>
                      <span className="context-variable-value" title={value}>
                        {value.length > 100 ? value.substring(0, 100) + '...' : value}
                      </span>
                    </div>
                  ));
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Panel - Conversation Log */}
        <div className="execution-conversation-panel">
          <div className="conversation-panel-header">
            <h3>Conversation</h3>
            {selectedRun?.startedAt && (
              <span className="conversation-time">
                Started {new Date(selectedRun.startedAt).toLocaleTimeString()}
              </span>
            )}
          </div>

          <div className="conversation-log">
            {conversationEntries.length === 0 ? (
              <div className="conversation-empty">
                <p>No conversation yet. Click "Run" to start the workflow.</p>
              </div>
            ) : (
              (() => {
                // Group entries by stepIndex
                const stepGroups: Map<number, ConversationEntry[]> = new Map();
                conversationEntries.forEach(entry => {
                  if (!stepGroups.has(entry.stepIndex)) {
                    stepGroups.set(entry.stepIndex, []);
                  }
                  const group = stepGroups.get(entry.stepIndex);
                  if (group) group.push(entry);
                });

                return Array.from(stepGroups.entries()).map(([stepIndex, entries]) => {
                  const isExpanded = expandedSteps.has(stepIndex);
                  const isHighlighted = selectedStepIndex === stepIndex;
                  const stepStart = entries.find(e => e.type === 'step-start');
                  const stepEnd = entries.find(e => e.type === 'step-end');
                  const contentEntries = entries.filter(e => e.type !== 'step-start' && e.type !== 'step-end');

                  return (
                    <div key={stepIndex} className={`step-accordion ${isHighlighted ? 'highlighted' : ''}`}>
                      {/* Clickable step header */}
                      <div
                        className={`step-accordion-header ${stepEnd?.status || 'running'}`}
                        onClick={() => toggleStepExpanded(stepIndex)}
                      >
                        <span className="step-accordion-toggle">
                          {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                        </span>
                        <span className="step-accordion-title">
                          Step {stepIndex + 1}: {stepStart?.stepName}
                        </span>
                        {stepEnd?.status && (
                          <span className="step-accordion-status">
                            {getStatusIcon(stepEnd.status, 14)}
                          </span>
                        )}
                      </div>

                      {/* Collapsible content */}
                      {isExpanded && (
                        <div className="step-accordion-content">
                          {/* Extracted variables for this step */}
                          {(() => {
                            const stepResult = displayStepResults[stepIndex];
                            if (stepResult?.extractedVariables && Object.keys(stepResult.extractedVariables).length > 0) {
                              return (
                                <div className="step-extracted-variables">
                                  <div className="step-extracted-header">
                                    <Braces size={12} />
                                    <span>Extracted Variables</span>
                                  </div>
                                  <div className="step-extracted-list">
                                    {Object.entries(stepResult.extractedVariables).map(([name, value]) => (
                                      <div key={name} className="step-extracted-item">
                                        <span className="step-extracted-name">{name}</span>
                                        <span className="step-extracted-value" title={value}>
                                          {value.length > 200 ? value.substring(0, 200) + '...' : value}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              );
                            }
                            return null;
                          })()}

                          {contentEntries.map((entry, entryIndex) => {
                            if (entry.type === 'tool-call' && entry.toolCall) {
                              const toolCall = entry.toolCall;
                              const isToolExpanded = expandedToolCalls.has(toolCall.id);
                              return (
                                <div key={entryIndex} className={`conversation-tool-call ${isToolExpanded ? 'expanded' : ''}`}>
                                  <div
                                    className="tool-call-header"
                                    onClick={() => toggleToolCallExpanded(toolCall.id)}
                                  >
                                    <span className="tool-call-toggle">
                                      {isToolExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                    </span>
                                    <div className="tool-call-badge">
                                      <Wrench size={12} />
                                      <span>{toolCall.toolName}</span>
                                      {toolCall.durationMs !== undefined && (
                                        <span className="tool-duration">{toolCall.durationMs}ms</span>
                                      )}
                                    </div>
                                    {toolCall.error && <span className="tool-error-indicator">Error</span>}
                                  </div>
                                  {isToolExpanded && (
                                    <div className="tool-call-details">
                                      <div className="tool-call-section">
                                        <div className="tool-call-section-label">Input</div>
                                        <pre className="tool-call-code">{JSON.stringify(toolCall.input, null, 2)}</pre>
                                      </div>
                                      {toolCall.output && (
                                        <div className="tool-call-section">
                                          <div className="tool-call-section-label">Output</div>
                                          <pre className="tool-call-code">{toolCall.output}</pre>
                                        </div>
                                      )}
                                      {toolCall.error && (
                                        <div className="tool-call-section tool-call-section-error">
                                          <div className="tool-call-section-label">Error</div>
                                          <pre className="tool-call-code">{toolCall.error}</pre>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            }

                            // Regular message
                            return (
                              <div key={entryIndex} className={`conversation-message ${entry.role}`}>
                                <div className="message-header">
                                  <span className="message-role">
                                    {entry.role === 'user' ? 'Prompt' : 'Response'}
                                  </span>
                                  {entry.timestamp && (
                                    <span className="message-time">
                                      {new Date(entry.timestamp).toLocaleTimeString()}
                                    </span>
                                  )}
                                </div>
                                <div className="message-content">{entry.content}</div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                });
              })()
            )}

            {/* Streaming content indicator */}
            {streamingContent && streamingRole && (
              <div className={`conversation-message ${streamingRole} streaming`}>
                <div className="message-header">
                  <span className="message-role">
                    {streamingRole === 'user' ? 'Prompt' : 'Response'}
                    <span className="streaming-indicator">
                      <Loader2 size={12} className="animate-spin" />
                    </span>
                  </span>
                </div>
                <div className="message-content">{streamingContent}</div>
              </div>
            )}

            <div ref={conversationEndRef} />
          </div>
        </div>
      </div>

      {/* Pause & Prompt Modal */}
      <Modal isOpen={showPauseModal && !!progress?.pauseContext} onClose={() => setShowPauseModal(false)} title="Step Paused - User Input Required">
        <Modal.Content>
          <div className="pause-info">
            <div className="pause-reason">
              <strong>Reason:</strong> {progress?.pauseReason}
            </div>
            {progress?.pauseContext?.previousAttempts && progress.pauseContext.previousAttempts.length > 0 && (
              <div className="pause-attempts">
                <strong>Previous Attempts:</strong>
                {progress.pauseContext.previousAttempts.map((attempt, i) => (
                  <div key={i} className="attempt-item">
                    <span className="attempt-number">Attempt {attempt.attemptNumber}</span>
                    <span className="attempt-error">{attempt.error}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">Provide additional context or instructions:</label>
            <textarea
              className="form-textarea"
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              placeholder="Enter instructions to help the step succeed..."
              rows={4}
            />
          </div>
        </Modal.Content>
        <Modal.Footer>
          <Button variant="secondary" onClick={handleSkip}>
            <SkipForward size={16} />
            Skip Step
          </Button>
          <Button
            variant="primary"
            onClick={handleResume}
            disabled={!userInput.trim()}
          >
            <Play size={16} />
            Resume with Input
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
