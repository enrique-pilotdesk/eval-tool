import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import type { Agent, ModelParameters, McpServer } from '@shared/types';
import { PROVIDERS, MODELS, getDefaultModel, type ProviderType } from '@shared/config';
import Select from '../components/Select';

export default function AgentEditorPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isNew = id === 'new';

  const [loading, setLoading] = useState(!isNew);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [provider, setProvider] = useState<ProviderType>('anthropic');
  const [model, setModel] = useState(getDefaultModel('anthropic'));
  const [systemPrompt, setSystemPrompt] = useState('');
  const [parameters, setParameters] = useState<ModelParameters>({
    temperature: 0.7,
    maxTokens: 4096,
  });
  const [mcpServerIds, setMcpServerIds] = useState<string[]>([]);
  const [availableMcpServers, setAvailableMcpServers] = useState<McpServer[]>([]);

  const [existingAgent, setExistingAgent] = useState<Agent | null>(null);

  useEffect(() => {
    loadDefaults();
    loadMcpServers();
    if (!isNew && id) {
      loadAgent(id);
    }
  }, [id, isNew]);

  async function loadDefaults() {
    try {
      const settings = await window.electronAPI.settings.get();
      if (isNew) {
        setProvider(settings.defaults.provider);
        setModel(settings.defaults.model);
        setParameters({
          temperature: settings.defaults.temperature,
          maxTokens: settings.defaults.maxTokens,
        });
      }
    } catch (error) {
      console.error('Failed to load defaults:', error);
    }
  }

  async function loadMcpServers() {
    try {
      const servers = await window.electronAPI.storage.list<McpServer>('mcpServers');
      setAvailableMcpServers(servers.filter((s) => s.enabled));
    } catch (error) {
      console.error('Failed to load MCP servers:', error);
    }
  }

  async function loadAgent(agentId: string) {
    try {
      const agent = await window.electronAPI.storage.read<Agent>('agents', agentId);
      if (agent) {
        setExistingAgent(agent);
        setName(agent.name);
        setDescription(agent.description || '');
        setProvider(agent.provider);
        setModel(agent.model);
        setSystemPrompt(agent.systemPrompt);
        setParameters(agent.parameters);
        setMcpServerIds(agent.mcpServerIds || []);
      }
    } catch (error) {
      console.error('Failed to load agent:', error);
    } finally {
      setLoading(false);
    }
  }

  function handleProviderChange(newProvider: ProviderType) {
    setProvider(newProvider);
    setModel(getDefaultModel(newProvider));
  }

  function toggleMcpServer(serverId: string) {
    setMcpServerIds((prev) =>
      prev.includes(serverId) ? prev.filter((sid) => sid !== serverId) : [...prev, serverId]
    );
  }

  async function handleSave() {
    const now = new Date().toISOString();
    const agent: Agent = {
      id: existingAgent?.id || crypto.randomUUID(),
      name: name.trim() || 'Untitled Agent',
      description: description.trim() || undefined,
      provider,
      model,
      systemPrompt,
      tools: existingAgent?.tools || [],
      skills: existingAgent?.skills || [],
      parameters,
      mcpServerIds,
      createdAt: existingAgent?.createdAt || now,
      updatedAt: now,
    };

    await window.electronAPI.storage.write('agents', agent);
    navigate('/agents');
  }

  async function handleDelete() {
    if (existingAgent && confirm('Are you sure you want to delete this agent?')) {
      await window.electronAPI.storage.delete('agents', existingAgent.id);
      navigate('/agents');
    }
  }

  function handleCancel() {
    navigate('/agents');
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <div className="page-header-left">
            <button className="btn btn-secondary btn-back" onClick={handleCancel}>
              <ArrowLeft size={16} />
              Back
            </button>
            <h1 className="page-title">Loading...</h1>
          </div>
        </header>
        <div className="page-content">
          <p>Loading agent...</p>
        </div>
      </>
    );
  }

  return (
    <>
      <header className="page-header">
        <div className="page-header-left">
          <button className="btn btn-secondary btn-back" onClick={handleCancel}>
            <ArrowLeft size={16} />
            Back
          </button>
          <h1 className="page-title">{isNew ? 'New Agent' : 'Edit Agent'}</h1>
        </div>
        <div className="page-actions">
          {!isNew && existingAgent && (
            <button className="btn btn-danger" onClick={handleDelete}>
              Delete
            </button>
          )}
          <button className="btn btn-primary" onClick={handleSave}>
            Save
          </button>
        </div>
      </header>
      <div className="page-content">
        <div className="editor-page-form">
          <div className="form-section">
            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Name</label>
                <input
                  type="text"
                  className="form-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="My Agent"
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

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Provider</label>
                <Select
                  value={provider}
                  onChange={(e) => handleProviderChange(e.target.value as ProviderType)}
                >
                  {PROVIDERS.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </Select>
              </div>

              <div className="form-group">
                <label className="form-label">Model</label>
                {provider === 'custom' ? (
                  <input
                    type="text"
                    className="form-input"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="model-name"
                  />
                ) : (
                  <Select
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  >
                    {MODELS[provider].map((m) => (
                      <option key={m.value} value={m.value}>{m.label}</option>
                    ))}
                  </Select>
                )}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">
                  Temperature ({parameters.temperature})
                </label>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.1"
                  value={parameters.temperature}
                  onChange={(e) =>
                    setParameters({ ...parameters, temperature: parseFloat(e.target.value) })
                  }
                />
                <p className="form-hint">0 = focused, 1 = creative</p>
              </div>

              <div className="form-group">
                <label className="form-label">Max Tokens</label>
                <input
                  type="number"
                  className="form-input"
                  value={parameters.maxTokens}
                  onChange={(e) =>
                    setParameters({ ...parameters, maxTokens: parseInt(e.target.value) || 4096 })
                  }
                  min={1}
                  max={200000}
                />
                <p className="form-hint">Maximum response length</p>
              </div>
            </div>
          </div>

          <div className="form-section">
            <div className="form-group">
              <label className="form-label">System Prompt</label>
              <textarea
                className="form-textarea form-textarea-large"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="You are a helpful assistant..."
                rows={12}
              />
            </div>
          </div>

          <div className="form-section">
            <div className="form-group">
              <label className="form-label">MCP Tools</label>
              {availableMcpServers.length === 0 ? (
                <div className="mcp-no-servers">
                  No MCP servers configured. Add servers in the MCP Servers section.
                </div>
              ) : (
                <div className="mcp-server-list">
                  {availableMcpServers.map((server) => {
                    const isSelected = mcpServerIds.includes(server.id);
                    return (
                      <div
                        key={server.id}
                        className="mcp-server-item"
                        onClick={() => toggleMcpServer(server.id)}
                      >
                        <label className="toggle-switch" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleMcpServer(server.id)}
                          />
                          <span className="toggle-slider"></span>
                        </label>
                        <div className="mcp-server-info">
                          <div className="mcp-server-name">{server.name}</div>
                          <div className="mcp-server-tools">
                            {server.availableTools.length} tool{server.availableTools.length !== 1 ? 's' : ''}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="form-hint">Enable MCP servers to give this agent access to external tools</p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
