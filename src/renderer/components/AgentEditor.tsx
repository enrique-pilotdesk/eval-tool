import { useState, useEffect } from 'react';
import type { Agent, ModelParameters, DefaultSettings } from '@shared/types';
import { PROVIDERS, MODELS, getDefaultModel, type ProviderType } from '@shared/config';
import Select from './Select';

interface AgentEditorProps {
  agent: Agent | null;
  defaults?: DefaultSettings;
  onSave: (agent: Agent) => void;
  onCancel: () => void;
  onDelete?: (id: string) => void;
}

export default function AgentEditor({ agent, defaults, onSave, onCancel, onDelete }: AgentEditorProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [provider, setProvider] = useState<ProviderType>(defaults?.provider || 'anthropic');
  const [model, setModel] = useState(defaults?.model || getDefaultModel(defaults?.provider || 'anthropic'));
  const [systemPrompt, setSystemPrompt] = useState('');
  const [parameters, setParameters] = useState<ModelParameters>({
    temperature: defaults?.temperature ?? 0.7,
    maxTokens: defaults?.maxTokens ?? 4096,
  });

  useEffect(() => {
    if (agent) {
      setName(agent.name);
      setDescription(agent.description || '');
      setProvider(agent.provider);
      setModel(agent.model);
      setSystemPrompt(agent.systemPrompt);
      setParameters(agent.parameters);
    }
  }, [agent]);

  function handleProviderChange(newProvider: ProviderType) {
    setProvider(newProvider);
    setModel(getDefaultModel(newProvider));
  }

  function handleSave() {
    const now = new Date().toISOString();
    const updatedAgent: Agent = {
      id: agent?.id || crypto.randomUUID(),
      name: name.trim() || 'Untitled Agent',
      description: description.trim() || undefined,
      provider,
      model,
      systemPrompt,
      tools: agent?.tools || [],
      skills: agent?.skills || [],
      parameters,
      createdAt: agent?.createdAt || now,
      updatedAt: now,
    };
    onSave(updatedAgent);
  }

  return (
    <div className="editor-overlay">
      <div className="editor-panel">
        <div className="editor-header">
          <h2 className="editor-title">{agent ? 'Edit Agent' : 'New Agent'}</h2>
          <button className="btn-icon" onClick={onCancel}>✕</button>
        </div>

        <div className="editor-content">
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

          <div className="form-group">
            <label className="form-label">System Prompt</label>
            <textarea
              className="form-textarea"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="You are a helpful assistant..."
              rows={8}
            />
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

        <div className="editor-footer">
          {agent && onDelete && (
            <button
              className="btn btn-danger"
              onClick={() => onDelete(agent.id)}
            >
              Delete
            </button>
          )}
          <div className="editor-footer-actions">
            <button className="btn btn-secondary" onClick={onCancel}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={handleSave}>
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
