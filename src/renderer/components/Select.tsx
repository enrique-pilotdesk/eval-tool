import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes } from 'react';

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  className?: string;
  inline?: boolean;
}

export default function Select({ className = '', inline = false, children, ...props }: SelectProps) {
  return (
    <div className={`select-wrapper ${inline ? 'select-wrapper-inline' : ''}`}>
      <select className={`form-select ${className}`} {...props}>
        {children}
      </select>
      <ChevronDown className="select-caret" size={14} />
    </div>
  );
}
