import { NavLink } from 'react-router-dom';
import type { ReactNode } from 'react';
import { Bot, ClipboardList, Play, Scale, Settings, FlaskConical, Plug, MessageSquare, Workflow } from 'lucide-react';

interface LayoutProps {
  children: ReactNode;
}

const navItems = [
  { to: '/agents', label: 'Agents', icon: Bot },
  { to: '/test-suites', label: 'Test Suites', icon: ClipboardList },
  { to: '/evaluations', label: 'Evaluations', icon: Play },
  { to: '/workflows', label: 'Workflows', icon: Workflow },
  { to: '/judges', label: 'Judges', icon: Scale },
  { to: '/mcp-servers', label: 'MCP Servers', icon: Plug },
  { to: '/playground', label: 'Playground', icon: MessageSquare },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export default function Layout({ children }: LayoutProps) {
  return (
    <div className="app-layout">
      <div className="titlebar" />
      <div className="app-body">
        <aside className="sidebar">
          <div className="sidebar-header">
            <FlaskConical className="sidebar-logo" size={72} strokeWidth={1.5} />
          </div>
          <nav className="sidebar-nav">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `nav-item ${isActive ? 'active' : ''}`
                }
              >
                <item.icon className="nav-icon" size={18} />
                {item.label}
              </NavLink>
            ))}
          </nav>
        </aside>
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}
