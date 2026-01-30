import type { InputHTMLAttributes } from 'react';

interface ToggleProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string;
}

export default function Toggle({ label, className = '', ...props }: ToggleProps) {
  return (
    <div className={`toggle-with-label ${className}`}>
      <label className="toggle-switch">
        <input type="checkbox" {...props} />
        <span className="toggle-slider"></span>
      </label>
      {label && <span className="toggle-label-text">{label}</span>}
    </div>
  );
}
