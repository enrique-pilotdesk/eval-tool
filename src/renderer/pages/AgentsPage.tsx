import { useState, useEffect } from 'react';
import type { Agent, DefaultSettings } from '@shared/types';
import AgentEditor from '../components/AgentEditor';

export default function AgentsPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [defaults, setDefaults] = useState<DefaultSettings | undefined>();
  const [loading, setLoading] = useState(true);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  useEffect(() => {
    loadAgents();
    loadDefaults();
  }, []);

  async function loadAgents() {
    try {
      const items = await window.electronAPI.storage.list<Agent>('agents');
      setAgents(items.sort((a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      ));
    } catch (error) {
      console.error('Failed to load agents:', error);
    } finally {
      setLoading(false);
    }
  }

  async function loadDefaults() {
    try {
      const settings = await window.electronAPI.settings.get();
      setDefaults(settings.defaults);
    } catch (error) {
      console.error('Failed to load defaults:', error);
    }
  }

  function handleCreate() {
    setEditingAgent(null);
    setIsCreating(true);
  }

  function handleEdit(agent: Agent) {
    setEditingAgent(agent);
    setIsCreating(true);
  }

  async function handleSave(agent: Agent) {
    await window.electronAPI.storage.write('agents', agent);
    setIsCreating(false);
    setEditingAgent(null);
    await loadAgents();
  }

  async function handleDelete(id: string) {
    if (confirm('Are you sure you want to delete this agent?')) {
      await window.electronAPI.storage.delete('agents', id);
      setIsCreating(false);
      setEditingAgent(null);
      await loadAgents();
    }
  }

  function handleCancel() {
    setIsCreating(false);
    setEditingAgent(null);
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <h1 className="page-title">Agents</h1>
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
        <h1 className="page-title">Agents</h1>
        <div className="page-actions">
          <button className="btn btn-primary" onClick={handleCreate}>
            + New Agent
          </button>
        </div>
      </header>
      <div className="page-content">
        {agents.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">🤖</div>
            <h2 className="empty-state-title">No agents yet</h2>
            <p className="empty-state-description">
              Create your first agent to start testing.
            </p>
            <button className="btn btn-primary" onClick={handleCreate}>
              + Create Agent
            </button>
          </div>
        ) : (
          <div className="list">
            {agents.map((agent) => (
              <div
                key={agent.id}
                className="list-item"
                onClick={() => handleEdit(agent)}
              >
                <div className="list-item-content">
                  <div className="list-item-title">{agent.name}</div>
                  <div className="list-item-subtitle">
                    {agent.provider} / {agent.model}
                    {agent.description && ` — ${agent.description}`}
                  </div>
                </div>
                <span className="badge badge-neutral">
                  {agent.tools.length} tools
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {isCreating && (
        <AgentEditor
          agent={editingAgent}
          defaults={editingAgent ? undefined : defaults}
          onSave={handleSave}
          onCancel={handleCancel}
          onDelete={editingAgent ? handleDelete : undefined}
        />
      )}
    </>
  );
}
