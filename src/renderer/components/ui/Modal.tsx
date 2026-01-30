import type { ReactNode } from 'react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: string;
  size?: 'default' | 'wide' | 'full';
}

interface ModalHeaderProps {
  children: ReactNode;
  onClose?: () => void;
}

interface ModalContentProps {
  children: ReactNode;
}

interface ModalFooterProps {
  children: ReactNode;
}

function Modal({ isOpen, onClose, children, title, size = 'default' }: ModalProps) {
  if (!isOpen) return null;

  const sizeClass = size === 'wide' ? 'editor-panel-wide' : size === 'full' ? 'editor-panel-full' : '';

  return (
    <div className="editor-overlay" onClick={onClose}>
      <div className={`editor-panel ${sizeClass}`} onClick={(e) => e.stopPropagation()}>
        {title && <ModalHeader onClose={onClose}>{title}</ModalHeader>}
        {children}
      </div>
    </div>
  );
}

function ModalHeader({ children, onClose }: ModalHeaderProps) {
  return (
    <div className="editor-header">
      <h2 className="editor-title">{children}</h2>
      {onClose && (
        <button className="btn-icon" onClick={onClose}>
          ✕
        </button>
      )}
    </div>
  );
}

function ModalContent({ children }: ModalContentProps) {
  return <div className="editor-content">{children}</div>;
}

function ModalFooter({ children }: ModalFooterProps) {
  return (
    <div className="editor-footer">
      <div className="editor-footer-actions">{children}</div>
    </div>
  );
}

Modal.Header = ModalHeader;
Modal.Content = ModalContent;
Modal.Footer = ModalFooter;

export default Modal;
