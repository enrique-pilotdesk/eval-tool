import { useState, useEffect, useRef, useCallback } from 'react';
import { Send, Trash2, Plus, MessageSquare, PanelRightOpen, PanelRightClose } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import Select from '../components/Select';
import type { Agent, ToolCall, ChatSession, ChatMessage, TokenUsage } from '@shared/types';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: ToolCall[];
  agentId?: string;
  agentName?: string;
  model?: string;
  tokenUsage?: TokenUsage;
  latencyMs?: number;
  timestamp: Date;
  isStreaming?: boolean;
}

export default function PlaygroundPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [currentSession, setCurrentSession] = useState<ChatSession | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [expandedToolCalls, setExpandedToolCalls] = useState<Set<string>>(new Set());
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const streamingMessageRef = useRef<string | null>(null);
  const streamingContentRef = useRef<string>('');
  const streamingToolCallsRef = useRef<ToolCall[]>([]);

  const loadSessions = useCallback(async () => {
    try {
      const sessionList = await window.electronAPI.storage.list<ChatSession>('chatSessions');
      setSessions(sessionList.sort((a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      ));
    } catch (error) {
      console.error('Failed to load sessions:', error);
    }
  }, []);

  const loadAgents = useCallback(async () => {
    try {
      const agentList = await window.electronAPI.storage.list<Agent>('agents');
      setAgents(agentList);
    } catch (error) {
      console.error('Failed to load agents:', error);
    }
  }, []);

  useEffect(() => {
    loadAgents();
    loadSessions();
  }, [loadAgents, loadSessions]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const unsubscribe = window.electronAPI.playground.onStream((data) => {
      if (!streamingMessageRef.current) return;

      if (data.type === 'text' && data.content) {
        streamingContentRef.current += data.content;
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === streamingMessageRef.current
              ? { ...msg, content: streamingContentRef.current }
              : msg
          )
        );
      } else if (data.type === 'tool_start' && data.toolCall) {
        streamingToolCallsRef.current = [...streamingToolCallsRef.current, data.toolCall];
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === streamingMessageRef.current
              ? { ...msg, toolCalls: [...streamingToolCallsRef.current] }
              : msg
          )
        );
      } else if (data.type === 'tool_end' && data.toolCall) {
        streamingToolCallsRef.current = streamingToolCallsRef.current.map((tc) =>
          tc.id === data.toolCall!.id ? data.toolCall! : tc
        );
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === streamingMessageRef.current
              ? { ...msg, toolCalls: [...streamingToolCallsRef.current] }
              : msg
          )
        );
      } else if (data.type === 'done') {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === streamingMessageRef.current
              ? { ...msg, isStreaming: false }
              : msg
          )
        );
        streamingMessageRef.current = null;
        streamingContentRef.current = '';
        streamingToolCallsRef.current = [];
      }
    });

    return unsubscribe;
  }, []);

  const saveSession = useCallback(async (session: ChatSession, msgs: Message[]) => {
    const chatMessages: ChatMessage[] = msgs
      .filter(m => !m.isStreaming)
      .map(m => ({
        id: m.id,
        role: m.role,
        content: m.content,
        toolCalls: m.toolCalls,
        agentId: m.agentId,
        agentName: m.agentName,
        model: m.model,
        tokenUsage: m.tokenUsage,
        latencyMs: m.latencyMs,
        timestamp: m.timestamp.toISOString(),
      }));

    const updatedSession: ChatSession = {
      ...session,
      messages: chatMessages,
      updatedAt: new Date().toISOString(),
    };

    await window.electronAPI.storage.write('chatSessions', updatedSession);
    setCurrentSession(updatedSession);
    loadSessions();
  }, [loadSessions]);

  async function handleNewSession() {
    if (!selectedAgentId) return;

    const agent = agents.find(a => a.id === selectedAgentId);
    const now = new Date();
    const newSession: ChatSession = {
      id: crypto.randomUUID(),
      name: `Chat with ${agent?.name || 'Agent'} - ${now.toLocaleDateString()}`,
      agentId: selectedAgentId,
      messages: [],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    await window.electronAPI.storage.write('chatSessions', newSession);
    setCurrentSession(newSession);
    setMessages([]);
    setExpandedToolCalls(new Set());
    loadSessions();
  }

  async function handleSelectSession(session: ChatSession) {
    setCurrentSession(session);
    setSelectedAgentId(session.agentId);
    setMessages(session.messages.map(m => ({
      id: m.id,
      role: m.role,
      content: m.content,
      toolCalls: m.toolCalls,
      agentId: m.agentId,
      agentName: m.agentName,
      model: m.model,
      tokenUsage: m.tokenUsage,
      latencyMs: m.latencyMs,
      timestamp: new Date(m.timestamp),
    })));
    setExpandedToolCalls(new Set());
  }

  async function handleDeleteSession(sessionId: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm('Delete this chat session?')) return;

    await window.electronAPI.storage.delete('chatSessions', sessionId);
    if (currentSession?.id === sessionId) {
      setCurrentSession(null);
      setMessages([]);
    }
    loadSessions();
  }

  async function handleSend() {
    if (!input.trim() || !selectedAgentId || isLoading || !currentSession) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: input.trim(),
      timestamp: new Date(),
    };

    const assistantMessageId = crypto.randomUUID();
    const currentAgent = agents.find(a => a.id === selectedAgentId);
    const assistantMessage: Message = {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
      toolCalls: [],
      agentId: selectedAgentId,
      agentName: currentAgent?.name || 'Unknown Agent',
      timestamp: new Date(),
      isStreaming: true,
    };

    streamingMessageRef.current = assistantMessageId;
    streamingContentRef.current = '';
    streamingToolCallsRef.current = [];

    const newMessages = [...messages, userMessage, assistantMessage];
    setMessages(newMessages);
    setIsLoading(true);
    setInput('');
    const startTime = Date.now();

    try {
      const history = messages.map((msg) => ({
        role: msg.role,
        content: msg.content,
      }));

      const result = await window.electronAPI.playground.run(
        selectedAgentId,
        userMessage.content,
        history
      );

      const latencyMs = Date.now() - startTime;

      const finalMessages = newMessages.map((msg) =>
        msg.id === assistantMessageId
          ? {
              ...msg,
              content: result.output,
              toolCalls: result.toolCalls,
              model: result.model,
              tokenUsage: result.tokenUsage,
              latencyMs,
              isStreaming: false,
            }
          : msg
      );

      setMessages(finalMessages);
      await saveSession(currentSession, finalMessages);
    } catch (error) {
      const errorMessages = newMessages.map((msg) =>
        msg.id === assistantMessageId
          ? {
              ...msg,
              content: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
              isStreaming: false,
            }
          : msg
      );
      setMessages(errorMessages);
      await saveSession(currentSession, errorMessages);
    } finally {
      setIsLoading(false);
      streamingMessageRef.current = null;
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function toggleToolCalls(messageId: string) {
    setExpandedToolCalls((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }
      return next;
    });
  }

  const selectedAgent = agents.find((a) => a.id === selectedAgentId);

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Playground</h1>
        <div className="page-actions">
          <Select
            value={selectedAgentId}
            onChange={(e) => setSelectedAgentId(e.target.value)}
            style={{ minWidth: 200 }}
          >
            <option value="">Select an agent...</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </Select>
          <button
            className="btn btn-primary btn-compact"
            onClick={handleNewSession}
            disabled={!selectedAgentId}
          >
            <Plus size={16} />
            New
          </button>
          <button
            className="btn btn-secondary btn-icon-only"
            onClick={() => setIsDrawerOpen(!isDrawerOpen)}
            title={isDrawerOpen ? 'Hide history' : 'Show history'}
          >
            {isDrawerOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
          </button>
        </div>
      </header>

      <div className="page-content playground-content">
        <div className="playground-layout">
          {/* Main chat area */}
          <div className="playground-main">
            {!currentSession ? (
              <div className="empty-state">
                <MessageSquare size={48} className="empty-state-icon" />
                <h2 className="empty-state-title">Start a conversation</h2>
                <p className="empty-state-description">
                  Select an agent and click "New Chat" to start a conversation,
                  or select a previous chat from the sidebar.
                </p>
              </div>
            ) : (
              <>
                <div className="playground-messages">
                  {messages.length === 0 ? (
                    <div className="playground-welcome">
                      <h2>Chat with {selectedAgent?.name}</h2>
                      <p>
                        Send a message to start a conversation. The agent can use tools to help complete
                        multi-step tasks.
                      </p>
                      {selectedAgent?.mcpServerIds && selectedAgent.mcpServerIds.length > 0 && (
                        <p className="playground-tools-hint">
                          This agent has access to MCP tools.
                        </p>
                      )}
                    </div>
                  ) : (
                    messages.map((message) => (
                      <div
                        key={message.id}
                        className={`playground-message playground-message-${message.role}`}
                      >
                        <div className="playground-message-header">
                          <span className="playground-message-role">
                            {message.role === 'user' ? 'You' : message.agentName || selectedAgent?.name || 'Assistant'}
                          </span>
                          <span className="playground-message-time">
                            {message.timestamp.toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="playground-message-content">
                          {message.content ? (
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                a({ children }) {
                                  return <span className="markdown-link">{children}</span>;
                                },
                                code({ className, children, ...props }) {
                                  const match = /language-(\w+)/.exec(className || '');
                                  const isInline = !match && !String(children).includes('\n');
                                  return isInline ? (
                                    <code className="inline-code" {...props}>
                                      {children}
                                    </code>
                                  ) : (
                                    <SyntaxHighlighter
                                      style={oneDark}
                                      language={match ? match[1] : 'text'}
                                      PreTag="div"
                                    >
                                      {String(children).replace(/\n$/, '')}
                                    </SyntaxHighlighter>
                                  );
                                },
                              }}
                            >
                              {message.content}
                            </ReactMarkdown>
                          ) : message.isStreaming ? (
                            <span className="playground-loading">Thinking...</span>
                          ) : null}
                        </div>
                        {message.toolCalls && message.toolCalls.length > 0 && (
                          <div className="playground-tool-calls">
                            <button
                              className="playground-tool-calls-toggle"
                              onClick={() => toggleToolCalls(message.id)}
                            >
                              {expandedToolCalls.has(message.id) ? '▼' : '▶'}{' '}
                              {message.toolCalls.length} tool call
                              {message.toolCalls.length !== 1 ? 's' : ''}
                            </button>
                            {expandedToolCalls.has(message.id) && (
                              <div className="playground-tool-calls-list">
                                {message.toolCalls.map((call, idx) => (
                                  <div key={call.id} className="playground-tool-call">
                                    <div className="playground-tool-call-header">
                                      <span className="playground-tool-call-name">
                                        {idx + 1}. {call.toolName}
                                      </span>
                                      <span className="playground-tool-call-server">
                                        {call.serverName}
                                      </span>
                                      {call.durationMs && (
                                        <span className="playground-tool-call-duration">
                                          {call.durationMs}ms
                                        </span>
                                      )}
                                    </div>
                                    <div className="playground-tool-call-body">
                                      <div className="playground-tool-call-section">
                                        <div className="playground-tool-call-label">Input</div>
                                        <pre className="playground-tool-call-content">
                                          {JSON.stringify(call.input, null, 2)}
                                        </pre>
                                      </div>
                                      {(call.output || call.error) && (
                                        <div className="playground-tool-call-section">
                                          <div className="playground-tool-call-label">
                                            {call.error ? 'Error' : 'Output'}
                                          </div>
                                          <pre
                                            className={`playground-tool-call-content ${call.error ? 'playground-tool-call-error' : ''}`}
                                          >
                                            {call.error || call.output || '(no output)'}
                                          </pre>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        {message.role === 'assistant' && !message.isStreaming && (message.model || message.tokenUsage || message.latencyMs) && (
                          <div className="playground-message-footer">
                            {message.model && <span className="playground-footer-item">{message.model}</span>}
                            {message.tokenUsage && (
                              <span className="playground-footer-item" title="Input / Output tokens">
                                {message.tokenUsage.inputTokens.toLocaleString()} in · {message.tokenUsage.outputTokens.toLocaleString()} out
                              </span>
                            )}
                            {message.latencyMs && (
                              <span className="playground-footer-item">
                                {message.latencyMs >= 1000
                                  ? `${(message.latencyMs / 1000).toFixed(1)}s`
                                  : `${message.latencyMs}ms`}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                  <div ref={messagesEndRef} />
                </div>

                <div className="playground-input-area">
                  <textarea
                    ref={inputRef}
                    className="playground-input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Type a message... (Enter to send, Shift+Enter for new line)"
                    disabled={isLoading}
                    rows={3}
                  />
                  <button
                    className="playground-send"
                    onClick={handleSend}
                    disabled={!input.trim() || isLoading}
                  >
                    <Send size={20} />
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Sessions drawer */}
          <div className={`playground-drawer ${isDrawerOpen ? 'open' : ''}`}>
            <div className="playground-drawer-header">
              <h3>Chat History</h3>
            </div>
            <div className="playground-sessions">
              {sessions.length === 0 ? (
                <div className="playground-no-sessions">
                  No chat sessions yet
                </div>
              ) : (
                sessions.map((session) => {
                  const agent = agents.find(a => a.id === session.agentId);
                  return (
                    <div
                      key={session.id}
                      className={`playground-session-item ${currentSession?.id === session.id ? 'active' : ''}`}
                      onClick={() => handleSelectSession(session)}
                    >
                      <MessageSquare size={16} className="playground-session-icon" />
                      <div className="playground-session-info">
                        <div className="playground-session-name">{session.name}</div>
                        <div className="playground-session-meta">
                          {agent?.name || 'Unknown'} • {session.messages.length} messages
                        </div>
                      </div>
                      <button
                        className="btn-icon-small"
                        onClick={(e) => handleDeleteSession(session.id, e)}
                        title="Delete session"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
