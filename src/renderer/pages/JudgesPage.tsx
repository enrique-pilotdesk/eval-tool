import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Scale } from 'lucide-react';
import type { Judge } from '@shared/types';
import { Badge, Button, EmptyState } from '../components/ui';

export default function JudgesPage() {
  const navigate = useNavigate();
  const [judges, setJudges] = useState<Judge[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadJudges();
  }, []);

  async function loadJudges() {
    try {
      const items = await window.electronAPI.storage.list<Judge>('judges');
      setJudges(items.sort((a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      ));
    } catch (error) {
      console.error('Failed to load judges:', error);
    } finally {
      setLoading(false);
    }
  }

  function handleCreate() {
    navigate('/judges/new');
  }

  function handleEdit(judge: Judge) {
    navigate(`/judges/${judge.id}`);
  }

  function getScoringLabel(method: Judge['scoringMethod']) {
    switch (method) {
      case 'binary': return 'Pass/Fail';
      case 'numeric': return '0-100';
      case 'rubric': return 'Rubric';
    }
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <h1 className="page-title">Judges</h1>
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
        <h1 className="page-title">Judges</h1>
        <div className="page-actions">
          <Button variant="primary" onClick={handleCreate}>
            + New Judge
          </Button>
        </div>
      </header>
      <div className="page-content">
        {judges.length === 0 ? (
          <EmptyState
            icon={<Scale size={48} />}
            title="No judges yet"
            description="Create a judge to automatically evaluate agent responses."
            action={
              <Button variant="primary" onClick={handleCreate}>
                + Create Judge
              </Button>
            }
          />
        ) : (
          <div className="list">
            {judges.map((judge) => (
              <div
                key={judge.id}
                className="list-item"
                onClick={() => handleEdit(judge)}
              >
                <div className="list-item-content">
                  <div className="list-item-title">{judge.name}</div>
                  <div className="list-item-subtitle">
                    {judge.provider} / {judge.model}
                    {judge.description && ` — ${judge.description}`}
                  </div>
                </div>
                <Badge variant="neutral">
                  {getScoringLabel(judge.scoringMethod)}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
