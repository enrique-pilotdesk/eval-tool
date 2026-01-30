import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plug } from 'lucide-react';
import type { McpServer } from '@shared/types';
import { Badge, Button, EmptyState } from '../components/ui';

export default function McpServersPage() {
  const navigate = useNavigate();
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadServers() {
    try {
      const serverList = await window.electronAPI.storage.list<McpServer>('mcpServers');
      setServers(
        serverList.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
      );
    } catch (error) {
      console.error('Failed to load MCP servers:', error);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadServers();
  }, []);

  function handleCreate() {
    navigate('/mcp-servers/new');
  }

  function handleEdit(server: McpServer) {
    navigate(`/mcp-servers/${server.id}`);
  }

  function getStatusBadge(server: McpServer) {
    if (!server.enabled) {
      return <Badge variant="neutral">Disabled</Badge>;
    }
    if (server.lastConnected) {
      return <Badge variant="success">Connected</Badge>;
    }
    return <Badge variant="warning">Not tested</Badge>;
  }

  if (loading) {
    return (
      <>
        <header className="page-header">
          <h1 className="page-title">MCP Servers</h1>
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
        <h1 className="page-title">MCP Servers</h1>
        <div className="page-actions">
          <Button variant="primary" onClick={handleCreate}>
            + New Server
          </Button>
        </div>
      </header>
      <div className="page-content">
        {servers.length === 0 ? (
          <EmptyState
            icon={<Plug size={48} />}
            title="No MCP servers"
            description="Add MCP (Model Context Protocol) servers to give your agents access to external tools."
            action={
              <Button variant="primary" onClick={handleCreate}>
                + Add Server
              </Button>
            }
          />
        ) : (
          <div className="list">
            {servers.map((server) => (
              <div
                key={server.id}
                className="list-item"
                onClick={() => handleEdit(server)}
              >
                <div className="list-item-content">
                  <div className="list-item-title">{server.name}</div>
                  <div className="list-item-subtitle">
                    {server.url}
                    {server.availableTools.length > 0 && (
                      <> • {server.availableTools.length} tools</>
                    )}
                  </div>
                </div>
                {getStatusBadge(server)}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
