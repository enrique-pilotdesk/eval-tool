import { Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import AgentsPage from './pages/AgentsPage';
import AgentEditorPage from './pages/AgentEditorPage';
import TestSuitesPage from './pages/TestSuitesPage';
import EvaluationsPage from './pages/EvaluationsPage';
import JudgesPage from './pages/JudgesPage';
import McpServersPage from './pages/McpServersPage';
import McpServerEditorPage from './pages/McpServerEditorPage';
import SettingsPage from './pages/SettingsPage';
import PalettePage from './pages/PalettePage';
import { useTheme } from './hooks/useTheme';

function App() {
  // Initialize theme from settings
  useTheme();

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/agents" replace />} />
        <Route path="/agents" element={<AgentsPage />} />
        <Route path="/agents/:id" element={<AgentEditorPage />} />
        <Route path="/test-suites" element={<TestSuitesPage />} />
        <Route path="/evaluations" element={<EvaluationsPage />} />
        <Route path="/judges" element={<JudgesPage />} />
        <Route path="/mcp-servers" element={<McpServersPage />} />
        <Route path="/mcp-servers/:id" element={<McpServerEditorPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/palette" element={<PalettePage />} />
      </Routes>
    </Layout>
  );
}

export default App;
