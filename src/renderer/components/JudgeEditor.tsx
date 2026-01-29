import { useState, useEffect } from 'react';
import type { Judge, RubricCriterion, NumericScoringConfig, DefaultSettings } from '@shared/types';
import { PROVIDERS, MODELS, getDefaultModel, type ProviderType } from '@shared/config';
import { Plus, Trash2 } from 'lucide-react';
import Select from './Select';

interface JudgeEditorProps {
  judge: Judge | null;
  defaults?: DefaultSettings;
  onSave: (judge: Judge) => void;
  onCancel: () => void;
  onDelete?: (id: string) => void;
}

const DEFAULT_CRITERION: RubricCriterion = {
  name: '',
  description: '',
  weight: 1,
  maxScore: 10,
};

const SCORING_METHODS = [
  { value: 'binary', label: 'Binary (Pass/Fail)', description: 'Simple pass or fail judgment' },
  { value: 'numeric', label: 'Numeric (0-100)', description: 'Score on a scale from 0 to 100' },
  { value: 'rubric', label: 'Rubric-Based', description: 'Multiple weighted criteria' },
] as const;

const DEFAULT_PROMPTS: Record<string, string> = {
  binary: `You are an evaluation judge. Determine if the response meets the expected criteria.

Be strict but fair. Only pass responses that fully meet the requirements.`,
  numeric: `You are an evaluation judge. Score responses on a scale from 0 to 10.

Consider accuracy, helpfulness, and clarity in your evaluation.`,
  rubric: `You are an evaluation judge. Score each rubric criterion carefully.

Be objective and consistent. Consider partial credit where appropriate.`,
};

export default function JudgeEditor({ judge, defaults, onSave, onCancel, onDelete }: JudgeEditorProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [provider, setProvider] = useState<ProviderType>(defaults?.provider || 'anthropic');
  const [model, setModel] = useState(defaults?.model || getDefaultModel(defaults?.provider || 'anthropic'));
  const [scoringMethod, setScoringMethod] = useState<'binary' | 'numeric' | 'rubric'>('numeric');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [numericConfig, setNumericConfig] = useState<NumericScoringConfig>({ maxScore: 10, passThreshold: 7 });
  const [rubricCriteria, setRubricCriteria] = useState<RubricCriterion[]>([
    { name: 'Accuracy', description: 'Is the information correct and relevant?', weight: 1, maxScore: 10 },
    { name: 'Helpfulness', description: 'Does it address the user\'s needs?', weight: 1, maxScore: 10 },
    { name: 'Clarity', description: 'Is the response clear and well-structured?', weight: 1, maxScore: 10 },
  ]);

  useEffect(() => {
    if (judge) {
      setName(judge.name);
      setDescription(judge.description || '');
      setProvider(judge.provider);
      setModel(judge.model);
      setScoringMethod(judge.scoringMethod);
      setSystemPrompt(judge.systemPrompt);
      if (judge.numericConfig) {
        setNumericConfig(judge.numericConfig);
      }
      if (judge.rubric?.criteria) {
        setRubricCriteria(judge.rubric.criteria);
      }
    } else {
      setSystemPrompt(DEFAULT_PROMPTS.numeric);
    }
  }, [judge]);

  function handleProviderChange(newProvider: ProviderType) {
    setProvider(newProvider);
    setModel(getDefaultModel(newProvider));
  }

  function handleScoringMethodChange(method: 'binary' | 'numeric' | 'rubric') {
    setScoringMethod(method);
    if (!judge && !systemPrompt.includes('customized')) {
      setSystemPrompt(DEFAULT_PROMPTS[method]);
    }
  }

  function handleAddCriterion() {
    setRubricCriteria([...rubricCriteria, { ...DEFAULT_CRITERION }]);
  }

  function handleRemoveCriterion(index: number) {
    setRubricCriteria(rubricCriteria.filter((_, i) => i !== index));
  }

  function handleCriterionChange(index: number, field: keyof RubricCriterion, value: string | number) {
    const updated = [...rubricCriteria];
    updated[index] = { ...updated[index], [field]: value };
    setRubricCriteria(updated);
  }

  function handleSave() {
    const now = new Date().toISOString();
    const rubricMaxScore = rubricCriteria.reduce((sum, c) => sum + c.maxScore, 0);
    const updatedJudge: Judge = {
      id: judge?.id || crypto.randomUUID(),
      name: name.trim() || 'Untitled Judge',
      description: description.trim() || undefined,
      provider,
      model,
      systemPrompt,
      scoringMethod,
      numericConfig: scoringMethod === 'numeric' ? numericConfig : undefined,
      rubric: scoringMethod === 'rubric' ? { criteria: rubricCriteria, maxScore: rubricMaxScore } : undefined,
      createdAt: judge?.createdAt || now,
      updatedAt: now,
    };
    onSave(updatedJudge);
  }

  return (
    <div className="editor-overlay">
      <div className="editor-panel editor-panel-wide">
        <div className="editor-header">
          <h2 className="editor-title">{judge ? 'Edit Judge' : 'New Judge'}</h2>
          <button className="btn-icon" onClick={onCancel}>✕</button>
        </div>

        <div className="editor-content">
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Name</label>
              <input
                type="text"
                className="form-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My Judge"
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

          <div className="form-group">
            <label className="form-label">Scoring Method</label>
            <div className="scoring-methods">
              {SCORING_METHODS.map((method) => (
                <label
                  key={method.value}
                  className={`scoring-method ${scoringMethod === method.value ? 'scoring-method-selected' : ''}`}
                >
                  <input
                    type="radio"
                    name="scoringMethod"
                    value={method.value}
                    checked={scoringMethod === method.value}
                    onChange={() => handleScoringMethodChange(method.value as 'binary' | 'numeric' | 'rubric')}
                  />
                  <div className="scoring-method-content">
                    <span className="scoring-method-label">{method.label}</span>
                    <span className="scoring-method-description">{method.description}</span>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {scoringMethod === 'numeric' && (
            <div className="form-group">
              <label className="form-label">Scoring Range</label>
              <div className="numeric-config">
                <div className="numeric-config-row">
                  <div className="numeric-config-field">
                    <label className="form-label-sm">Max Score</label>
                    <input
                      type="number"
                      className="form-input"
                      value={numericConfig.maxScore}
                      onChange={(e) => setNumericConfig({ ...numericConfig, maxScore: parseInt(e.target.value) || 10 })}
                      min={1}
                      max={100}
                    />
                  </div>
                  <div className="numeric-config-field">
                    <label className="form-label-sm">Pass Threshold</label>
                    <input
                      type="number"
                      className="form-input"
                      value={numericConfig.passThreshold}
                      onChange={(e) => setNumericConfig({ ...numericConfig, passThreshold: parseInt(e.target.value) || 0 })}
                      min={0}
                      max={numericConfig.maxScore}
                    />
                  </div>
                </div>
                <p className="form-hint">
                  Scores from 0 to {numericConfig.maxScore}. Responses scoring {numericConfig.passThreshold} or higher will pass.
                </p>
              </div>
            </div>
          )}

          {scoringMethod === 'rubric' && (
            <div className="form-group">
              <label className="form-label">Rubric Criteria</label>
              <div className="rubric-editor">
                {rubricCriteria.map((criterion, index) => (
                  <div key={index} className="rubric-criterion">
                    <div className="rubric-criterion-header">
                      <input
                        type="text"
                        className="form-input rubric-criterion-name"
                        value={criterion.name}
                        onChange={(e) => handleCriterionChange(index, 'name', e.target.value)}
                        placeholder="Criterion name"
                      />
                      <div className="rubric-criterion-score">
                        <span className="rubric-score-label">Max</span>
                        <input
                          type="number"
                          className="form-input rubric-score-input"
                          value={criterion.maxScore}
                          onChange={(e) => handleCriterionChange(index, 'maxScore', parseInt(e.target.value) || 0)}
                          min={1}
                          max={100}
                        />
                      </div>
                      <button
                        type="button"
                        className="btn-icon rubric-remove-btn"
                        onClick={() => handleRemoveCriterion(index)}
                        disabled={rubricCriteria.length <= 1}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                    <input
                      type="text"
                      className="form-input rubric-criterion-description"
                      value={criterion.description}
                      onChange={(e) => handleCriterionChange(index, 'description', e.target.value)}
                      placeholder="Description of what this criterion evaluates"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-secondary rubric-add-btn"
                  onClick={handleAddCriterion}
                >
                  <Plus size={16} />
                  Add Criterion
                </button>
                <p className="form-hint">
                  Total max score: {rubricCriteria.reduce((sum, c) => sum + c.maxScore, 0)}
                </p>
              </div>
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Judge System Prompt</label>
            <textarea
              className="form-textarea"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="Instructions for how the judge should evaluate responses..."
              rows={6}
            />
            <p className="form-hint">
              General instructions for the judge. The prompt, response, and scoring format are injected automatically.
            </p>
          </div>
        </div>

        <div className="editor-footer">
          {judge && onDelete && (
            <button
              className="btn btn-danger"
              onClick={() => onDelete(judge.id)}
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
