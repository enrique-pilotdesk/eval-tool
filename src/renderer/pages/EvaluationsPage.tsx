import { useState, useEffect, useCallback } from 'react';
import { Play, ArrowLeft, Info } from 'lucide-react';
import Select from '../components/Select';
import type { Evaluation, EvaluationResult, EvaluationSummary, Agent, TestSuite, Judge, ToolCall, TestPrompt } from '@shared/types';

interface EvaluationProgress {
  evaluationId: string;
  status: 'running' | 'judging' | 'completed' | 'failed';
  currentPrompt: number;
  totalPrompts: number;
  results?: EvaluationResult[];
  error?: string;
}

// Represents either the current run or a historical run
interface DisplayRun {
  id: string;
  label: string;
  results: EvaluationResult[];
  summary?: EvaluationSummary;
  completedAt?: string;
  isCurrent: boolean;
}

export default function EvaluationsPage() {
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [testSuites, setTestSuites] = useState<TestSuite[]>([]);
  const [judges, setJudges] = useState<Judge[]>([]);
  const [loading, setLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [selectedEvaluation, setSelectedEvaluation] = useState<Evaluation | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string>('current');
  const [progress, setProgress] = useState<EvaluationProgress | null>(null);
  const [selectedResult, setSelectedResult] = useState<EvaluationResult | null>(null);
  const [selectedToolCalls, setSelectedToolCalls] = useState<ToolCall[] | null>(null);
  const [selectedExpectedPrompt, setSelectedExpectedPrompt] = useState<TestPrompt | null>(null);

  // New evaluation form state
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [selectedTestSuiteId, setSelectedTestSuiteId] = useState('');
  const [selectedJudgeId, setSelectedJudgeId] = useState('');
  const [evalName, setEvalName] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [evals, agentList, suiteList, judgeList] = await Promise.all([
        window.electronAPI.storage.list<Evaluation>('evaluations'),
        window.electronAPI.storage.list<Agent>('agents'),
        window.electronAPI.storage.list<TestSuite>('testSuites'),
        window.electronAPI.storage.list<Judge>('judges'),
      ]);
      setEvaluations(evals.sort((a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ));
      setAgents(agentList);
      setTestSuites(suiteList);
      setJudges(judgeList);

      // Update selected evaluation if it exists
      if (selectedEvaluation) {
        const updated = evals.find(e => e.id === selectedEvaluation.id);
        if (updated) {
          setSelectedEvaluation(updated);
        }
      }
    } catch (error) {
      console.error('Failed to load data:', error);
    } finally {
      setLoading(false);
    }
  }, [selectedEvaluation]);

  useEffect(() => {
    loadData();
  }, []);

  // Subscribe to progress updates
  useEffect(() => {
    const unsubscribe = window.electronAPI.evaluation.onProgress((progressData) => {
      const prog = progressData as EvaluationProgress;
      setProgress(prog);

      // Update selected evaluation results in real-time
      if (prog.results && selectedEvaluation && prog.evaluationId === selectedEvaluation.id) {
        const results = prog.results;
        setSelectedEvaluation((prev) =>
          prev ? { ...prev, results } : prev
        );
      }

      // Reload data when evaluation completes or fails
      if (prog.status === 'completed' || prog.status === 'failed') {
        loadData();
        setTimeout(() => setProgress(null), 2000);
      }
    });

    return unsubscribe;
  }, [loadData, selectedEvaluation]);

  function handleCreate() {
    setIsCreating(true);
    setSelectedAgentId(agents[0]?.id || '');
    setSelectedTestSuiteId(testSuites[0]?.id || '');
    setSelectedJudgeId('');
    setEvalName('');
  }

  async function handleCreateEvaluation() {
    const agent = agents.find(a => a.id === selectedAgentId);
    const suite = testSuites.find(s => s.id === selectedTestSuiteId);

    if (!agent || !suite) return;

    const now = new Date().toISOString();
    const evaluation: Evaluation = {
      id: crypto.randomUUID(),
      name: evalName.trim() || `${agent.name} - ${suite.name}`,
      agentId: selectedAgentId,
      testSuiteId: selectedTestSuiteId,
      judgeId: selectedJudgeId || undefined,
      status: 'pending',
      results: [],
      createdAt: now,
    };

    await window.electronAPI.storage.write('evaluations', evaluation);
    setIsCreating(false);
    await loadData();
  }

  async function handleDelete(id: string) {
    if (confirm('Are you sure you want to delete this evaluation?')) {
      await window.electronAPI.storage.delete('evaluations', id);
      setSelectedEvaluation(null);
      await loadData();
    }
  }

  async function runEvaluation(id: string) {
    await window.electronAPI.evaluation.run(id);
  }

  async function retryFailed(id: string) {
    await window.electronAPI.evaluation.run(id, { retryFailedOnly: true });
  }

  async function stopEvaluation(id: string) {
    await window.electronAPI.evaluation.stop(id);
  }

  function hasFailedResults(evaluation: Evaluation): boolean {
    return evaluation.results.some((r) => r.status === 'failed' || r.error);
  }

  function getAgentName(id: string) {
    return agents.find(a => a.id === id)?.name || 'Unknown Agent';
  }

  function getTestSuiteName(id: string) {
    return testSuites.find(s => s.id === id)?.name || 'Unknown Suite';
  }

  function getStatusBadgeClass(status: Evaluation['status']) {
    switch (status) {
      case 'completed': return 'badge-success';
      case 'running': return 'badge-warning';
      case 'judging': return 'badge-warning';
      case 'failed': return 'badge-error';
      default: return 'badge-neutral';
    }
  }

  function formatRunDate(dateStr: string): string {
    const date = new Date(dateStr);
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function getAvailableRuns(evaluation: Evaluation): DisplayRun[] {
    const runs: DisplayRun[] = [];

    // Add current run if it has results
    if (evaluation.results.length > 0 || evaluation.status === 'running') {
      runs.push({
        id: 'current',
        label: 'Current' + (evaluation.completedAt ? ` — ${formatRunDate(evaluation.completedAt)}` : ' — In progress'),
        results: evaluation.results,
        summary: evaluation.summary,
        completedAt: evaluation.completedAt,
        isCurrent: true,
      });
    }

    // Add historical runs (newest first)
    if (evaluation.runs) {
      const historicalRuns = [...evaluation.runs].reverse();
      const totalRuns = historicalRuns.length;
      historicalRuns.forEach((run, index) => {
        runs.push({
          id: run.id,
          label: `Run ${totalRuns - index} — ${formatRunDate(run.completedAt)}`,
          results: run.results,
          summary: run.summary,
          completedAt: run.completedAt,
          isCurrent: false,
        });
      });
    }

    return runs;
  }

  function getSelectedRun(evaluation: Evaluation): DisplayRun | null {
    const runs = getAvailableRuns(evaluation);
    return runs.find(r => r.id === selectedRunId) || runs[0] || null;
  }

  async function updateEvaluationJudge(evaluationId: string, judgeId: string | undefined) {
    const evaluation = evaluations.find(e => e.id === evaluationId);
    if (!evaluation) return;

    const updated: Evaluation = {
      ...evaluation,
      judgeId: judgeId || undefined,
    };

    await window.electronAPI.storage.write('evaluations', updated);
    setSelectedEvaluation(updated);
    await loadData();
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <h1 className="page-title">Evaluations</h1>
        </header>
        <div className="page-content">
          <p>Loading...</p>
        </div>
      </>
    );
  }

  // Show evaluation details
  if (selectedEvaluation) {
    return (
      <>
        <header className="page-header">
          <div className="page-header-left">
            <button className="btn btn-secondary btn-back" onClick={() => setSelectedEvaluation(null)}>
              <ArrowLeft size={16} />
              Back
            </button>
            <h1 className="page-title">{selectedEvaluation.name}</h1>
          </div>
          <div className="page-actions">
            {selectedEvaluation.status === 'running' ? (
              <button
                className="btn btn-warning"
                onClick={() => stopEvaluation(selectedEvaluation.id)}
              >
                Stop
              </button>
            ) : (
              <>
                {hasFailedResults(selectedEvaluation) && (
                  <button
                    className="btn btn-warning"
                    onClick={() => retryFailed(selectedEvaluation.id)}
                  >
                    Retry Failed
                  </button>
                )}
                <button
                  className="btn btn-primary"
                  onClick={() => runEvaluation(selectedEvaluation.id)}
                >
                  {selectedEvaluation.results.length > 0 ? 'Re-run All' : 'Run'}
                </button>
              </>
            )}
            <button
              className="btn btn-danger"
              onClick={() => handleDelete(selectedEvaluation.id)}
            >
              Delete
            </button>
          </div>
        </header>
        <div className="page-content">
          <div className="eval-details">
            {/* Config Bar: Test Suite | Agent | Judge */}
            <div className="eval-config-bar">
              <div className="eval-config-item">
                <span className="eval-config-label">Test Suite</span>
                <span className="eval-config-value">{getTestSuiteName(selectedEvaluation.testSuiteId)}</span>
              </div>
              <div className="eval-config-item">
                <span className="eval-config-label">Agent</span>
                <span className="eval-config-value">{getAgentName(selectedEvaluation.agentId)}</span>
              </div>
              <div className="eval-config-item">
                <span className="eval-config-label">Judge</span>
                <Select
                  className="form-select-sm eval-config-select"
                  value={selectedEvaluation.judgeId || ''}
                  onChange={(e) => updateEvaluationJudge(selectedEvaluation.id, e.target.value || undefined)}
                >
                  <option value="">None</option>
                  {judges.map((j) => (
                    <option key={j.id} value={j.id}>{j.name}</option>
                  ))}
                </Select>
              </div>
              <div className="eval-config-item eval-config-status">
                <span className={`badge ${getStatusBadgeClass(selectedEvaluation.status)}`}>
                  {selectedEvaluation.status}
                </span>
              </div>
            </div>

            {/* Summary Bar */}
            {(() => {
              const availableRuns = getAvailableRuns(selectedEvaluation);
              const selectedRun = getSelectedRun(selectedEvaluation);

              if (!selectedRun?.summary) return null;

              return (
                <div className="eval-summary-bar">
                  <div className="eval-summary-stats">
                    <div className="eval-stat">
                      <span className="eval-stat-value">{selectedRun.summary.totalPrompts}</span>
                      <span className="eval-stat-label">Total</span>
                    </div>
                    <div className="eval-stat">
                      <span className="eval-stat-value eval-stat-success">{selectedRun.summary.passed}</span>
                      <span className="eval-stat-label">Passed</span>
                    </div>
                    <div className="eval-stat">
                      <span className="eval-stat-value eval-stat-error">{selectedRun.summary.failed}</span>
                      <span className="eval-stat-label">Failed</span>
                    </div>
                    {selectedRun.summary.averageScore !== undefined && (
                      <div className="eval-stat">
                        <span className="eval-stat-value">{selectedRun.summary.averageScore.toFixed(1)}</span>
                        <span className="eval-stat-label">Avg Score</span>
                      </div>
                    )}
                    <div className="eval-stat">
                      <span className="eval-stat-value">{selectedRun.summary.averageLatencyMs.toFixed(0)}ms</span>
                      <span className="eval-stat-label">Avg Latency</span>
                    </div>
                  </div>
                  {availableRuns.length > 1 && (
                    <Select
                      className="form-select-sm"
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
              );
            })()}

            {/* Progress bar when running or judging */}
            {progress && progress.evaluationId === selectedEvaluation.id && progress.status !== 'completed' && (
              <div className="eval-progress-bar">
                <span className="progress-label">
                  {progress.status === 'judging' ? 'Judging...' : 'Running...'}
                </span>
                <div className="progress-bar">
                  <div
                    className="progress-fill"
                    style={{ width: `${(progress.currentPrompt / progress.totalPrompts) * 100}%` }}
                  />
                </div>
                <span className="progress-text">{progress.currentPrompt} / {progress.totalPrompts}</span>
              </div>
            )}

            {/* Results Table */}
            {(() => {
              const selectedRun = getSelectedRun(selectedEvaluation);
              const results = selectedRun?.results || [];

              if (results.length > 0) {
                return (
                  <div className="eval-results">
                    <div className="results-table-wrapper">
                      <table className="results-table">
                        <thead>
                          <tr>
                            <th className="col-num">#</th>
                            <th className="col-prompt">Prompt</th>
                            <th className="col-response">Response</th>
                            <th className="col-tools">Tools</th>
                            <th className="col-judgement">Judgement</th>
                            <th className="col-result">Result</th>
                          </tr>
                        </thead>
                        <tbody>
                          {results.map((result, index) => {
                            const hasRubricDetails = result.judgeResult?.criteria && Object.keys(result.judgeResult.criteria).length > 0;
                            const isRunning = result.status === 'running';
                            const isPending = result.status === 'pending';
                            const isFailed = result.status === 'failed' || result.error;
                            return (
                              <tr
                                key={result.promptId}
                                className={`${isFailed ? 'row-error' : ''} ${isRunning ? 'row-running' : ''} ${isPending ? 'row-pending' : ''} ${hasRubricDetails ? 'row-clickable' : ''}`}
                                onClick={hasRubricDetails ? () => setSelectedResult(result) : undefined}
                              >
                                <td className="col-num">
                                  {isRunning ? (
                                    <span className="status-indicator status-running" title="Running" />
                                  ) : isPending ? (
                                    <span className="status-indicator status-pending" title="Pending" />
                                  ) : (
                                    index + 1
                                  )}
                                </td>
                                <td className="col-prompt">
                                  <div className="cell-content">{result.input}</div>
                                </td>
                                <td className="col-response">
                                  <div className="cell-content">
                                    {isRunning ? (
                                      <span className="text-muted">Running...</span>
                                    ) : isPending ? (
                                      <span className="text-muted">Pending</span>
                                    ) : result.error ? (
                                      <span className="text-error">{result.error}</span>
                                    ) : (
                                      result.output
                                    )}
                                  </div>
                                  {result.status === 'completed' && (
                                    <div className="cell-meta">
                                      {result.latencyMs}ms
                                      {(() => {
                                        const testSuite = testSuites.find(s => s.id === selectedEvaluation.testSuiteId);
                                        const prompt = testSuite?.prompts.find(p => p.id === result.promptId);
                                        if (prompt && (prompt.expectedBehavior || prompt.expectedOutput)) {
                                          return (
                                            <button
                                              className="btn-icon-inline"
                                              title="View expected result"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setSelectedExpectedPrompt(prompt);
                                              }}
                                            >
                                              <Info size={14} />
                                            </button>
                                          );
                                        }
                                        return null;
                                      })()}
                                    </div>
                                  )}
                                </td>
                                <td className="col-tools">
                                  {result.toolCalls && result.toolCalls.length > 0 ? (
                                    (() => {
                                      const toolCalls = result.toolCalls;
                                      return (
                                        <span
                                          className="tool-calls-badge"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setSelectedToolCalls(toolCalls);
                                          }}
                                        >
                                          {toolCalls.length} call{toolCalls.length !== 1 ? 's' : ''}
                                        </span>
                                      );
                                    })()
                                  ) : (
                                    <span className="text-muted">—</span>
                                  )}
                                </td>
                                <td className="col-judgement">
                                  <div className="cell-content">
                                    {result.judgeResult?.reasoning || '—'}
                                  </div>
                                  {hasRubricDetails && (
                                    <div className="cell-meta">Click for rubric details</div>
                                  )}
                                </td>
                                <td className="col-result">
                                  {isRunning ? (
                                    <span className="badge badge-warning">Running</span>
                                  ) : isPending ? (
                                    <span className="badge badge-neutral">Pending</span>
                                  ) : isFailed ? (
                                    <span className="badge badge-error">Failed</span>
                                  ) : result.judgeResult ? (
                                    <span className={`badge ${result.judgeResult.passed ? 'badge-success' : 'badge-error'}`}>
                                      {result.judgeResult.passed ? 'Pass' : 'Fail'}
                                      {result.judgeResult.score !== undefined && ` (${result.judgeResult.score})`}
                                    </span>
                                  ) : selectedEvaluation.judgeId && (selectedEvaluation.status === 'judging' || selectedEvaluation.status === 'running') ? (
                                    <span className="badge badge-warning">Judging</span>
                                  ) : selectedEvaluation.judgeId ? (
                                    <span className="badge badge-neutral">Pending</span>
                                  ) : (
                                    <span className="badge badge-success">Done</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              } else if (selectedEvaluation.status !== 'running') {
                return (
                  <div className="empty-state">
                    <p>No results yet. Run this evaluation to see results.</p>
                    <button
                      className="btn btn-primary"
                      onClick={() => runEvaluation(selectedEvaluation.id)}
                    >
                      Run Evaluation
                    </button>
                  </div>
                );
              }
              return null;
            })()}
          </div>
        </div>

        {/* Rubric Detail Modal */}
        {selectedResult && selectedResult.judgeResult?.criteria && (
          <div className="editor-overlay" onClick={() => setSelectedResult(null)}>
            <div className="editor-panel rubric-detail-panel" onClick={(e) => e.stopPropagation()}>
              <div className="editor-header">
                <h2 className="editor-title">Rubric Scoring Details</h2>
                <button className="btn-icon" onClick={() => setSelectedResult(null)}>✕</button>
              </div>

              <div className="editor-content">
                <div className="rubric-detail-section">
                  <h4 className="rubric-detail-label">Prompt</h4>
                  <div className="rubric-detail-text">{selectedResult.input}</div>
                </div>

                <div className="rubric-detail-section">
                  <h4 className="rubric-detail-label">Response</h4>
                  <div className="rubric-detail-text">{selectedResult.output}</div>
                </div>

                <div className="rubric-detail-section">
                  <h4 className="rubric-detail-label">Criteria Scores</h4>
                  <div className="rubric-criteria-list">
                    {Object.entries(selectedResult.judgeResult.criteria).map(([name, score]) => (
                      <div key={name} className="rubric-criteria-item">
                        <span className="rubric-criteria-name">{name}</span>
                        <span className="rubric-criteria-score">{score}</span>
                      </div>
                    ))}
                  </div>
                  {selectedResult.judgeResult.score !== undefined && (
                    <div className="rubric-total-score">
                      <span className="rubric-total-label">Total Score</span>
                      <span className="rubric-total-value">{selectedResult.judgeResult.score}</span>
                    </div>
                  )}
                </div>

                <div className="rubric-detail-section">
                  <h4 className="rubric-detail-label">Reasoning</h4>
                  <div className="rubric-detail-text">{selectedResult.judgeResult.reasoning}</div>
                </div>

                <div className="rubric-detail-section">
                  <h4 className="rubric-detail-label">Result</h4>
                  <span className={`badge ${selectedResult.judgeResult.passed ? 'badge-success' : 'badge-error'}`}>
                    {selectedResult.judgeResult.passed ? 'Pass' : 'Fail'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tool Calls Modal */}
        {selectedToolCalls && (
          <div className="editor-overlay" onClick={() => setSelectedToolCalls(null)}>
            <div className="editor-panel tool-calls-modal" onClick={(e) => e.stopPropagation()}>
              <div className="editor-header">
                <h2 className="editor-title">Tool Calls ({selectedToolCalls.length})</h2>
                <button className="btn-icon" onClick={() => setSelectedToolCalls(null)}>✕</button>
              </div>

              <div className="editor-content">
                <div className="tool-call-list">
                  {selectedToolCalls.map((call, index) => (
                    <div key={call.id} className="tool-call-item">
                      <div className="tool-call-header">
                        <div>
                          <div className="tool-call-name">{index + 1}. {call.toolName}</div>
                          <div className="tool-call-server">{call.serverName}</div>
                        </div>
                        {call.durationMs !== undefined && (
                          <div className="tool-call-duration">{call.durationMs}ms</div>
                        )}
                      </div>
                      <div className="tool-call-body">
                        <div className="tool-call-section">
                          <div className="tool-call-label">Input</div>
                          <div className="tool-call-content">
                            {JSON.stringify(call.input, null, 2)}
                          </div>
                        </div>
                        <div className="tool-call-section">
                          <div className="tool-call-label">
                            {call.error ? 'Error' : 'Output'}
                          </div>
                          <div className={`tool-call-content ${call.error ? 'tool-call-error' : ''}`}>
                            {call.error || call.output || '(no output)'}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Expected Result Modal */}
        {selectedExpectedPrompt && (
          <div className="editor-overlay" onClick={() => setSelectedExpectedPrompt(null)}>
            <div className="editor-panel expected-result-modal" onClick={(e) => e.stopPropagation()}>
              <div className="editor-header">
                <h2 className="editor-title">Expected Result</h2>
                <button className="btn-icon" onClick={() => setSelectedExpectedPrompt(null)}>✕</button>
              </div>

              <div className="editor-content">
                <div className="expected-result-section">
                  <h4 className="expected-result-label">Prompt</h4>
                  <div className="expected-result-text">{selectedExpectedPrompt.input}</div>
                </div>

                {selectedExpectedPrompt.expectedBehavior && (
                  <div className="expected-result-section">
                    <h4 className="expected-result-label">Expected Behavior</h4>
                    <div className="expected-result-text">{selectedExpectedPrompt.expectedBehavior}</div>
                  </div>
                )}

                {selectedExpectedPrompt.expectedOutput && (
                  <div className="expected-result-section">
                    <h4 className="expected-result-label">Expected Output</h4>
                    <div className="expected-result-text">{selectedExpectedPrompt.expectedOutput}</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Evaluations</h1>
        <div className="page-actions">
          <button
            className="btn btn-primary"
            onClick={handleCreate}
            disabled={agents.length === 0 || testSuites.length === 0}
          >
            + New Evaluation
          </button>
        </div>
      </header>
      <div className="page-content">
        {agents.length === 0 || testSuites.length === 0 ? (
          <div className="empty-state">
            <Play className="empty-state-icon" size={48} />
            <h2 className="empty-state-title">Not ready yet</h2>
            <p className="empty-state-description">
              {agents.length === 0 && 'Create an agent first. '}
              {testSuites.length === 0 && 'Create a test suite first.'}
            </p>
          </div>
        ) : evaluations.length === 0 ? (
          <div className="empty-state">
            <Play className="empty-state-icon" size={48} />
            <h2 className="empty-state-title">No evaluations yet</h2>
            <p className="empty-state-description">
              Run an evaluation to test an agent against a test suite.
            </p>
            <button className="btn btn-primary" onClick={handleCreate}>
              + Run Evaluation
            </button>
          </div>
        ) : (
          <div className="list">
            {evaluations.map((evaluation) => (
              <div
                key={evaluation.id}
                className="list-item"
                onClick={() => {
                  setSelectedEvaluation(evaluation);
                  setSelectedRunId('current');
                }}
              >
                <div className="list-item-content">
                  <div className="list-item-title">{evaluation.name}</div>
                  <div className="list-item-subtitle">
                    {getAgentName(evaluation.agentId)} • {getTestSuiteName(evaluation.testSuiteId)}
                  </div>
                </div>
                <span className={`badge ${getStatusBadgeClass(evaluation.status)}`}>
                  {evaluation.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {isCreating && (
        <div className="editor-overlay">
          <div className="editor-panel">
            <div className="editor-header">
              <h2 className="editor-title">New Evaluation</h2>
              <button className="btn-icon" onClick={() => setIsCreating(false)}>✕</button>
            </div>

            <div className="editor-content">
              <div className="form-group">
                <label className="form-label">Name (optional)</label>
                <input
                  type="text"
                  className="form-input"
                  value={evalName}
                  onChange={(e) => setEvalName(e.target.value)}
                  placeholder="Auto-generated if empty"
                />
              </div>

              <div className="form-group">
                <label className="form-label">Agent</label>
                <Select
                  value={selectedAgentId}
                  onChange={(e) => setSelectedAgentId(e.target.value)}
                >
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>{agent.name}</option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label className="form-label">Test Suite</label>
                <Select
                  value={selectedTestSuiteId}
                  onChange={(e) => setSelectedTestSuiteId(e.target.value)}
                >
                  {testSuites.map((suite) => (
                    <option key={suite.id} value={suite.id}>
                      {suite.name} ({suite.prompts.length} prompts)
                    </option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label className="form-label">Judge (optional)</label>
                <Select
                  value={selectedJudgeId}
                  onChange={(e) => setSelectedJudgeId(e.target.value)}
                >
                  <option value="">No judge - manual review</option>
                  {judges.map((judge) => (
                    <option key={judge.id} value={judge.id}>{judge.name}</option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="editor-footer">
              <div className="editor-footer-actions">
                <button className="btn btn-secondary" onClick={() => setIsCreating(false)}>
                  Cancel
                </button>
                <button
                  className="btn btn-primary"
                  onClick={handleCreateEvaluation}
                  disabled={!selectedAgentId || !selectedTestSuiteId}
                >
                  Create Evaluation
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
