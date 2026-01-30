import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Workflow as WorkflowIcon } from 'lucide-react';
import type { Workflow } from '@shared/types';

export default function WorkflowsPage() {
  const navigate = useNavigate();
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadWorkflows();
  }, []);

  async function loadWorkflows() {
    try {
      const items = await window.electronAPI.storage.list<Workflow>('workflows');
      setWorkflows(items.sort((a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      ));
    } catch (error) {
      console.error('Failed to load workflows:', error);
    } finally {
      setLoading(false);
    }
  }

  function handleCreate() {
    navigate('/workflows/new');
  }

  function handleEdit(workflow: Workflow) {
    navigate(`/workflows/${workflow.id}`);
  }

  function getDecompositionStatusBadge(status: Workflow['decompositionStatus']) {
    switch (status) {
      case 'completed':
        return 'badge-success';
      case 'pending':
        return 'badge-warning';
      case 'failed':
        return 'badge-error';
      default:
        return 'badge-neutral';
    }
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <h1 className="page-title">Workflows</h1>
        </header>
        <div className="page-content">
          <p>Loading...</p>
        </div>
      </>
    );
  }

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Workflows</h1>
        <div className="page-actions">
          <button className="btn btn-primary" onClick={handleCreate}>
            + New Workflow
          </button>
        </div>
      </header>
      <div className="page-content">
        {workflows.length === 0 ? (
          <div className="empty-state">
            <WorkflowIcon className="empty-state-icon" size={48} />
            <h2 className="empty-state-title">No workflows yet</h2>
            <p className="empty-state-description">
              Create a workflow to define multi-step tasks that an AI agent can execute sequentially.
            </p>
            <button className="btn btn-primary" onClick={handleCreate}>
              + Create Workflow
            </button>
          </div>
        ) : (
          <div className="list">
            {workflows.map((workflow) => (
              <div
                key={workflow.id}
                className="list-item"
                onClick={() => handleEdit(workflow)}
              >
                <div className="list-item-content">
                  <div className="list-item-title">{workflow.name}</div>
                  <div className="list-item-subtitle">
                    {workflow.steps.length} steps
                    {workflow.description && ` — ${workflow.description}`}
                  </div>
                </div>
                <span className={`badge ${getDecompositionStatusBadge(workflow.decompositionStatus)}`}>
                  {workflow.decompositionStatus}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
