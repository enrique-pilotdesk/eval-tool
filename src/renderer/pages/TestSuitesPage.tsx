import { useState, useEffect, useRef } from 'react';
import { ClipboardList } from 'lucide-react';
import type { TestSuite, TestPrompt } from '@shared/types';

export default function TestSuitesPage() {
  const [testSuites, setTestSuites] = useState<TestSuite[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingSuite, setEditingSuite] = useState<TestSuite | null>(null);
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    loadTestSuites();
  }, []);

  async function loadTestSuites() {
    try {
      const items = await window.electronAPI.storage.list<TestSuite>('testSuites');
      setTestSuites(items.sort((a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      ));
    } catch (error) {
      console.error('Failed to load test suites:', error);
    } finally {
      setLoading(false);
    }
  }

  function handleCreate() {
    setEditingSuite(null);
    setIsEditing(true);
  }

  function handleEdit(suite: TestSuite) {
    setEditingSuite(suite);
    setIsEditing(true);
  }

  async function handleSave(suite: TestSuite) {
    await window.electronAPI.storage.write('testSuites', suite);
    setIsEditing(false);
    setEditingSuite(null);
    await loadTestSuites();
  }

  async function handleDelete(id: string) {
    if (confirm('Are you sure you want to delete this test suite?')) {
      await window.electronAPI.storage.delete('testSuites', id);
      setIsEditing(false);
      setEditingSuite(null);
      await loadTestSuites();
    }
  }

  function handleBack() {
    setIsEditing(false);
    setEditingSuite(null);
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <h1 className="page-title">Test Suites</h1>
        </header>
        <div className="page-content">
          <p>Loading...</p>
        </div>
      </>
    );
  }

  // Show editor view
  if (isEditing) {
    return (
      <TestSuiteEditor
        testSuite={editingSuite}
        onSave={handleSave}
        onBack={handleBack}
        onDelete={editingSuite ? handleDelete : undefined}
      />
    );
  }

  // Show list view
  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Test Suites</h1>
        <div className="page-actions">
          <button className="btn btn-primary" onClick={handleCreate}>
            + New Test Suite
          </button>
        </div>
      </header>
      <div className="page-content">
        {testSuites.length === 0 ? (
          <div className="empty-state">
            <ClipboardList className="empty-state-icon" size={48} />
            <h2 className="empty-state-title">No test suites yet</h2>
            <p className="empty-state-description">
              Create a test suite to define prompts for testing your agents.
            </p>
            <button className="btn btn-primary" onClick={handleCreate}>
              + Create Test Suite
            </button>
          </div>
        ) : (
          <div className="list">
            {testSuites.map((suite) => (
              <div
                key={suite.id}
                className="list-item"
                onClick={() => handleEdit(suite)}
              >
                <div className="list-item-content">
                  <div className="list-item-title">{suite.name}</div>
                  <div className="list-item-subtitle">
                    {suite.description || 'No description'}
                  </div>
                </div>
                <span className="badge badge-neutral">
                  {suite.prompts.length} prompts
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

// Inline editor component
interface TestSuiteEditorProps {
  testSuite: TestSuite | null;
  onSave: (testSuite: TestSuite) => void;
  onBack: () => void;
  onDelete?: (id: string) => void;
}

function TestSuiteEditor({ testSuite, onSave, onBack, onDelete }: TestSuiteEditorProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [prompts, setPrompts] = useState<TestPrompt[]>([]);
  const tableRef = useRef<HTMLTableElement>(null);

  useEffect(() => {
    if (testSuite) {
      setName(testSuite.name);
      setDescription(testSuite.description || '');
      setPrompts(testSuite.prompts.length > 0 ? testSuite.prompts : [createEmptyPrompt()]);
    } else {
      setName('');
      setDescription('');
      setPrompts([createEmptyPrompt()]);
    }
  }, [testSuite]);

  function createEmptyPrompt(): TestPrompt {
    return {
      id: crypto.randomUUID(),
      input: '',
      expectedBehavior: '',
      tags: [],
    };
  }

  function updatePrompt(index: number, field: 'input' | 'expectedBehavior', value: string) {
    const updated = [...prompts];
    updated[index] = { ...updated[index], [field]: value };
    setPrompts(updated);
  }

  function addRow() {
    setPrompts([...prompts, createEmptyPrompt()]);
    setTimeout(() => {
      const inputs = tableRef.current?.querySelectorAll('tbody tr:last-child textarea');
      if (inputs?.[0]) {
        (inputs[0] as HTMLTextAreaElement).focus();
      }
    }, 0);
  }

  function removeRow(index: number) {
    if (prompts.length <= 1) {
      setPrompts([createEmptyPrompt()]);
    } else {
      setPrompts(prompts.filter((_, i) => i !== index));
    }
  }

  function handleKeyDown(e: React.KeyboardEvent, rowIndex: number, field: 'input' | 'expectedBehavior') {
    if (e.key === 'Tab' && !e.shiftKey && field === 'expectedBehavior' && rowIndex === prompts.length - 1) {
      e.preventDefault();
      addRow();
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSave();
    }
  }

  function handleSave() {
    const now = new Date().toISOString();
    const updatedSuite: TestSuite = {
      id: testSuite?.id || crypto.randomUUID(),
      name: name.trim() || 'Untitled Test Suite',
      description: description.trim() || undefined,
      prompts: prompts.filter((p) => p.input.trim()),
      tags: [],
      createdAt: testSuite?.createdAt || now,
      updatedAt: now,
    };
    onSave(updatedSuite);
  }

  const filledPrompts = prompts.filter(p => p.input.trim()).length;

  return (
    <>
      <header className="page-header">
        <div className="page-header-left">
          <button className="btn btn-secondary btn-back" onClick={onBack}>
            ← Back
          </button>
          <h1 className="page-title">
            {testSuite ? 'Edit Test Suite' : 'New Test Suite'}
          </h1>
        </div>
        <div className="page-actions">
          {testSuite && onDelete && (
            <button className="btn btn-danger" onClick={() => onDelete(testSuite.id)}>
              Delete
            </button>
          )}
          <button className="btn btn-primary" onClick={handleSave}>
            Save
          </button>
        </div>
      </header>

      <div className="page-content subpage-content">
        <div className="subpage-form">
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Name</label>
              <input
                type="text"
                className="form-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My Test Suite"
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

        <div className="subpage-table-section">
          <div className="section-header">
            <h3 className="section-title">
              Test Prompts
              <span className="section-count">{filledPrompts} prompts</span>
            </h3>
            <button className="btn btn-secondary btn-sm" onClick={addRow}>
              + Add Row
            </button>
          </div>

          <div className="table-container">
            <table className="prompts-table" ref={tableRef}>
              <thead>
                <tr>
                  <th className="col-num">#</th>
                  <th className="col-prompt">Prompt</th>
                  <th className="col-expected">Expected Behavior</th>
                  <th className="col-actions"></th>
                </tr>
              </thead>
              <tbody>
                {prompts.map((prompt, index) => (
                  <tr key={prompt.id}>
                    <td className="col-num">{index + 1}</td>
                    <td className="col-prompt">
                      <textarea
                        value={prompt.input}
                        onChange={(e) => updatePrompt(index, 'input', e.target.value)}
                        onKeyDown={(e) => handleKeyDown(e, index, 'input')}
                        placeholder="Enter the prompt to test..."
                        rows={2}
                      />
                    </td>
                    <td className="col-expected">
                      <textarea
                        value={prompt.expectedBehavior || ''}
                        onChange={(e) => updatePrompt(index, 'expectedBehavior', e.target.value)}
                        onKeyDown={(e) => handleKeyDown(e, index, 'expectedBehavior')}
                        placeholder="What should the agent do?"
                        rows={2}
                      />
                    </td>
                    <td className="col-actions">
                      <button
                        className="btn-icon btn-icon-sm"
                        onClick={() => removeRow(index)}
                        title="Remove row"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="table-hint">
            Tab from last cell to add row • Cmd+Enter to save
          </p>
        </div>
      </div>
    </>
  );
}
