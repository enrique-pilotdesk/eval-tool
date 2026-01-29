import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import type { McpServer, McpServerAuth, McpToolDefinition } from '@shared/types';
import Select from '../components/Select';

type AuthType = McpServerAuth['type'];

export default function McpServerEditorPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isNew = id === 'new';

  const [loading, setLoading] = useState(!isNew);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [authType, setAuthType] = useState<AuthType>('none');
  const [apiKey, setApiKey] = useState('');
  const [bearerToken, setBearerToken] = useState('');
  const [customHeaders, setCustomHeaders] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showBearerToken, setShowBearerToken] = useState(false);

  const [existingServer, setExistingServer] = useState<McpServer | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    tools?: McpToolDefinition[];
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (!isNew && id) {
      loadServer(id);
    }
  }, [id, isNew]);

  async function loadServer(serverId: string) {
    try {
      const server = await window.electronAPI.storage.read<McpServer>('mcpServers', serverId);
      if (server) {
        setExistingServer(server);
        setName(server.name);
        setDescription(server.description || '');
        setUrl(server.url);
        setAuthType(server.auth.type);
        setApiKey(server.auth.apiKey || '');
        setBearerToken(server.auth.bearerToken || '');
        setCustomHeaders(
          server.auth.customHeaders
            ? Object.entries(server.auth.customHeaders)
                .map(([k, v]) => `${k}: ${v}`)
                .join('\n')
            : ''
        );
        setEnabled(server.enabled);
      }
    } catch (error) {
      console.error('Failed to load MCP server:', error);
    } finally {
      setLoading(false);
    }
  }

  function buildAuth(): McpServerAuth {
    const auth: McpServerAuth = { type: authType };

    switch (authType) {
      case 'api_key':
        auth.apiKey = apiKey;
        break;
      case 'bearer':
        auth.bearerToken = bearerToken;
        break;
      case 'custom_headers':
        auth.customHeaders = parseCustomHeaders(customHeaders);
        break;
    }

    return auth;
  }

  function parseCustomHeaders(text: string): Record<string, string> {
    const headers: Record<string, string> = {};
    const lines = text.split('\n').filter((line) => line.trim());

    for (const line of lines) {
      const colonIndex = line.indexOf(':');
      if (colonIndex > 0) {
        const key = line.substring(0, colonIndex).trim();
        const value = line.substring(colonIndex + 1).trim();
        if (key && value) {
          headers[key] = value;
        }
      }
    }

    return headers;
  }

  function buildServer(): McpServer {
    const now = new Date().toISOString();
    return {
      id: existingServer?.id || crypto.randomUUID(),
      name: name.trim() || 'Untitled Server',
      description: description.trim() || undefined,
      url: url.trim(),
      auth: buildAuth(),
      enabled,
      availableTools: testResult?.tools || existingServer?.availableTools || [],
      lastConnected: testResult?.success ? now : existingServer?.lastConnected,
      createdAt: existingServer?.createdAt || now,
      updatedAt: now,
    };
  }

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);

    try {
      const testServer = buildServer();
      const result = await window.electronAPI.mcp.testConnection(testServer);
      setTestResult(result);
    } catch (error) {
      setTestResult({
        success: false,
        error: error instanceof Error ? error.message : 'Test failed',
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    const server = buildServer();
    await window.electronAPI.storage.write('mcpServers', server);
    navigate('/mcp-servers');
  }

  async function handleDelete() {
    if (existingServer && confirm('Are you sure you want to delete this MCP server?')) {
      await window.electronAPI.storage.delete('mcpServers', existingServer.id);
      navigate('/mcp-servers');
    }
  }

  function handleCancel() {
    navigate('/mcp-servers');
  }

  const isValidUrl = url.trim().startsWith('http://') || url.trim().startsWith('https://');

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
          <p>Loading MCP server...</p>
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
          <h1 className="page-title">{isNew ? 'New MCP Server' : 'Edit MCP Server'}</h1>
        </div>
        <div className="page-actions">
          {!isNew && existingServer && (
            <button className="btn btn-danger" onClick={handleDelete}>
              Delete
            </button>
          )}
          <button className="btn btn-primary" onClick={handleSave} disabled={!name.trim() || !isValidUrl}>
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
                  placeholder="My MCP Server"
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

            <div className="form-group">
              <label className="form-label">URL</label>
              <input
                type="text"
                className="form-input"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/mcp"
              />
              <p className="form-hint">HTTP/SSE endpoint for the MCP server</p>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Authentication</label>
                <Select value={authType} onChange={(e) => setAuthType(e.target.value as AuthType)}>
                  <option value="none">None</option>
                  <option value="api_key">API Key</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="custom_headers">Custom Headers</option>
                </Select>
              </div>

              <div className="form-group">
                <label className="form-label">Status</label>
                <div className="toggle-with-label">
                  <label className="toggle-switch">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                    />
                    <span className="toggle-slider"></span>
                  </label>
                  <span className="toggle-label-text">{enabled ? 'Enabled' : 'Disabled'}</span>
                </div>
                <p className="form-hint">Disabled servers won't be available for agents</p>
              </div>
            </div>

            {authType === 'api_key' && (
              <div className="form-group">
                <label className="form-label">API Key</label>
                <div className="input-with-toggle">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    className="form-input"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="Enter API key"
                  />
                  <button
                    type="button"
                    className="input-toggle-btn"
                    onClick={() => setShowApiKey(!showApiKey)}
                    title={showApiKey ? 'Hide' : 'Show'}
                  >
                    {showApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <p className="form-hint">Sent as X-API-Key header</p>
              </div>
            )}

            {authType === 'bearer' && (
              <div className="form-group">
                <label className="form-label">Bearer Token</label>
                <div className="input-with-toggle">
                  <input
                    type={showBearerToken ? 'text' : 'password'}
                    className="form-input"
                    value={bearerToken}
                    onChange={(e) => setBearerToken(e.target.value)}
                    placeholder="Enter bearer token"
                  />
                  <button
                    type="button"
                    className="input-toggle-btn"
                    onClick={() => setShowBearerToken(!showBearerToken)}
                    title={showBearerToken ? 'Hide' : 'Show'}
                  >
                    {showBearerToken ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <p className="form-hint">Sent as Authorization: Bearer header</p>
              </div>
            )}

            {authType === 'custom_headers' && (
              <div className="form-group">
                <label className="form-label">Custom Headers</label>
                <textarea
                  className="form-textarea"
                  value={customHeaders}
                  onChange={(e) => setCustomHeaders(e.target.value)}
                  placeholder="Header-Name: value&#10;Another-Header: value"
                  rows={4}
                />
                <p className="form-hint">One header per line in "Name: Value" format</p>
              </div>
            )}
          </div>

          <div className="form-section">
            <div className="section-header">
              <label className="form-label" style={{ marginBottom: 0 }}>
                Test Connection
              </label>
              <button
                className="btn btn-secondary btn-sm"
                onClick={handleTestConnection}
                disabled={!isValidUrl || testing}
              >
                {testing ? 'Testing...' : 'Test'}
              </button>
            </div>

            {testResult && (
              <div
                className={`mcp-test-result ${testResult.success ? 'mcp-test-success' : 'mcp-test-error'}`}
              >
                {testResult.success ? (
                  <>
                    <div className="mcp-test-status">Connected successfully</div>
                    {testResult.tools && testResult.tools.length > 0 && (
                      <div className="mcp-tools-list">
                        <div className="mcp-tools-header">
                          Available Tools ({testResult.tools.length})
                        </div>
                        {testResult.tools.map((tool) => (
                          <div key={tool.name} className="mcp-tool-item">
                            <div className="mcp-tool-name">{tool.name}</div>
                            <div className="mcp-tool-description">{tool.description}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="mcp-test-status">Connection failed: {testResult.error}</div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
