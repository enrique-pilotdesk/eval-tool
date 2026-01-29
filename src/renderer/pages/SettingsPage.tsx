import { useState, useEffect } from 'react';
import Select from '../components/Select';
import type { Settings } from '@shared/types';
import { PROVIDERS, MODELS, getDefaultModel, type ProviderType } from '@shared/config';

type TestStatus = 'idle' | 'testing' | 'success' | 'error';

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [anthropicTestStatus, setAnthropicTestStatus] = useState<TestStatus>('idle');
  const [anthropicTestError, setAnthropicTestError] = useState<string>('');
  const [openaiTestStatus, setOpenaiTestStatus] = useState<TestStatus>('idle');
  const [openaiTestError, setOpenaiTestError] = useState<string>('');
  const [showAnthropicKey, setShowAnthropicKey] = useState(false);
  const [showOpenaiKey, setShowOpenaiKey] = useState(false);

  useEffect(() => {
    loadSettings();
  }, []);

  async function loadSettings() {
    try {
      const data = await window.electronAPI.settings.get();
      setSettings(data);
    } catch (error) {
      console.error('Failed to load settings:', error);
    } finally {
      setLoading(false);
    }
  }

  async function updateSettings(updates: Partial<Settings>) {
    if (!settings) return;

    try {
      await window.electronAPI.settings.set(updates);
      setSettings({ ...settings, ...updates });
    } catch (error) {
      console.error('Failed to update settings:', error);
    }
  }

  async function selectDataFolder() {
    const folder = await window.electronAPI.dialog.selectFolder();
    if (folder) {
      await updateSettings({ dataPath: folder });
    }
  }

  async function testAnthropicKey() {
    if (!settings?.apiKeys.anthropic) return;

    setAnthropicTestStatus('testing');
    setAnthropicTestError('');

    const result = await window.electronAPI.api.testAnthropicKey(settings.apiKeys.anthropic);

    if (result.success) {
      setAnthropicTestStatus('success');
    } else {
      setAnthropicTestStatus('error');
      setAnthropicTestError(result.error || 'Unknown error');
    }
  }

  async function testOpenAIKey() {
    if (!settings?.apiKeys.openai) return;

    setOpenaiTestStatus('testing');
    setOpenaiTestError('');

    const result = await window.electronAPI.api.testOpenAIKey(settings.apiKeys.openai);

    if (result.success) {
      setOpenaiTestStatus('success');
    } else {
      setOpenaiTestStatus('error');
      setOpenaiTestError(result.error || 'Unknown error');
    }
  }

  function getTestButtonText(status: TestStatus) {
    switch (status) {
      case 'testing': return 'Testing...';
      case 'success': return 'Valid';
      case 'error': return 'Failed';
      default: return 'Test';
    }
  }

  function getTestButtonClass(status: TestStatus) {
    switch (status) {
      case 'success': return 'btn btn-test btn-test-success';
      case 'error': return 'btn btn-test btn-test-error';
      default: return 'btn btn-secondary btn-test';
    }
  }

  if (loading || !settings) {
    return (
      <>
        <header className="page-header">
          <h1 className="page-title">Settings</h1>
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
        <h1 className="page-title">Settings</h1>
      </header>
      <div className="page-content">
        <div className="card" style={{ marginBottom: '16px' }}>
          <h2 className="card-title">Data Storage</h2>
          <p className="card-description" style={{ marginBottom: '12px' }}>
            Location where EvalTool stores agents, test suites, and evaluations.
          </p>
          <div className="form-group">
            <label className="form-label">Data Path</label>
            <div className="input-with-button">
              <input
                type="text"
                className="form-input"
                value={settings.dataPath}
                readOnly
              />
              <button className="btn btn-secondary" onClick={selectDataFolder}>
                Browse...
              </button>
            </div>
          </div>
        </div>

        <div className="card" style={{ marginBottom: '16px' }}>
          <h2 className="card-title">API Keys</h2>
          <p className="card-description" style={{ marginBottom: '12px' }}>
            Configure API keys for different providers.
          </p>
          <div className="form-group">
            <label className="form-label">Anthropic API Key</label>
            <div className="input-with-button">
              <div className="input-with-eye">
                <input
                  type={showAnthropicKey ? 'text' : 'password'}
                  className="form-input"
                  placeholder="sk-ant-..."
                  value={settings.apiKeys.anthropic || ''}
                  onChange={(e) => {
                    setAnthropicTestStatus('idle');
                    updateSettings({
                      apiKeys: { ...settings.apiKeys, anthropic: e.target.value },
                    });
                  }}
                />
                <button
                  type="button"
                  className="btn-eye"
                  onClick={() => setShowAnthropicKey(!showAnthropicKey)}
                  title={showAnthropicKey ? 'Hide API key' : 'Show API key'}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    {showAnthropicKey ? (
                      <>
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </>
                    ) : (
                      <>
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </>
                    )}
                  </svg>
                </button>
              </div>
              <button
                className={getTestButtonClass(anthropicTestStatus)}
                onClick={testAnthropicKey}
                disabled={!settings.apiKeys.anthropic || anthropicTestStatus === 'testing'}
              >
                {getTestButtonText(anthropicTestStatus)}
              </button>
            </div>
            {anthropicTestStatus === 'error' && (
              <p className="form-error">{anthropicTestError}</p>
            )}
          </div>
          <div className="form-group">
            <label className="form-label">OpenAI API Key</label>
            <div className="input-with-button">
              <div className="input-with-eye">
                <input
                  type={showOpenaiKey ? 'text' : 'password'}
                  className="form-input"
                  placeholder="sk-..."
                  value={settings.apiKeys.openai || ''}
                  onChange={(e) => {
                    setOpenaiTestStatus('idle');
                    updateSettings({
                      apiKeys: { ...settings.apiKeys, openai: e.target.value },
                    });
                  }}
                />
                <button
                  type="button"
                  className="btn-eye"
                  onClick={() => setShowOpenaiKey(!showOpenaiKey)}
                  title={showOpenaiKey ? 'Hide API key' : 'Show API key'}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    {showOpenaiKey ? (
                      <>
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </>
                    ) : (
                      <>
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </>
                    )}
                  </svg>
                </button>
              </div>
              <button
                className={getTestButtonClass(openaiTestStatus)}
                onClick={testOpenAIKey}
                disabled={!settings.apiKeys.openai || openaiTestStatus === 'testing'}
              >
                {getTestButtonText(openaiTestStatus)}
              </button>
            </div>
            {openaiTestStatus === 'error' && (
              <p className="form-error">{openaiTestError}</p>
            )}
          </div>
        </div>

        <div className="card" style={{ marginBottom: '16px' }}>
          <h2 className="card-title">Defaults</h2>
          <p className="card-description" style={{ marginBottom: '12px' }}>
            Default settings for new agents.
          </p>
          <div className="form-group">
            <label className="form-label">Default Provider</label>
            <Select
              value={settings.defaults.provider}
              onChange={(e) => {
                const newProvider = e.target.value as ProviderType;
                updateSettings({
                  defaults: {
                    ...settings.defaults,
                    provider: newProvider,
                    model: getDefaultModel(newProvider),
                  },
                });
              }}
            >
              {PROVIDERS.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </Select>
          </div>
          <div className="form-group">
            <label className="form-label">Default Model</label>
            {settings.defaults.provider === 'custom' ? (
              <input
                type="text"
                className="form-input"
                value={settings.defaults.model}
                onChange={(e) =>
                  updateSettings({
                    defaults: { ...settings.defaults, model: e.target.value },
                  })
                }
                placeholder="model-name"
              />
            ) : (
              <Select
                value={settings.defaults.model}
                onChange={(e) =>
                  updateSettings({
                    defaults: { ...settings.defaults, model: e.target.value },
                  })
                }
              >
                {MODELS[settings.defaults.provider as ProviderType].map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </Select>
            )}
          </div>
          <div className="form-group">
            <label className="form-label">
              Default Temperature ({settings.defaults.temperature})
            </label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.1"
              value={settings.defaults.temperature}
              onChange={(e) =>
                updateSettings({
                  defaults: {
                    ...settings.defaults,
                    temperature: parseFloat(e.target.value),
                  },
                })
              }
            />
            <p className="form-hint">
              Controls randomness: 0 = focused and deterministic, 1 = creative and varied.
            </p>
          </div>
        </div>

        <div className="card">
          <h2 className="card-title">Appearance</h2>
          <p className="card-description" style={{ marginBottom: '12px' }}>
            Customize how EvalTool looks.
          </p>
          <div className="form-group">
            <label className="form-label">Theme</label>
            <Select
              value={settings.ui.theme}
              onChange={(e) => {
                const newTheme = e.target.value as 'light' | 'dark' | 'system';
                document.documentElement.setAttribute('data-theme', newTheme);
                updateSettings({
                  ui: {
                    ...settings.ui,
                    theme: newTheme,
                  },
                });
              }}
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </Select>
          </div>
        </div>
      </div>
    </>
  );
}
