import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot } from 'lucide-react';
import type { Agent } from '@shared/types';
import { Badge, Button, EmptyState } from '../components/ui';

export default function AgentsPage() {
  const navigate = useNavigate();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadAgents();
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

  function handleCreate() {
    navigate('/agents/new');
  }

  function handleEdit(agent: Agent) {
    navigate(`/agents/${agent.id}`);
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
          <Button variant="primary" onClick={handleCreate}>
            + New Agent
          </Button>
        </div>
      </header>
      <div className="page-content">
        {agents.length === 0 ? (
          <EmptyState
            icon={<Bot size={48} />}
            title="No agents yet"
            description="Create your first agent to start testing."
            action={
              <Button variant="primary" onClick={handleCreate}>
                + Create Agent
              </Button>
            }
          />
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
                <Badge variant="neutral">
                  {agent.mcpServerIds?.length || 0} MCP servers
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
