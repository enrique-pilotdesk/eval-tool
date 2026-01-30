import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { InputHTMLAttributes } from 'react';

interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  inputSize?: 'default' | 'sm';
}

export default function PasswordInput({
  inputSize = 'default',
  className = '',
  ...props
}: PasswordInputProps) {
  const [showPassword, setShowPassword] = useState(false);

  const inputClasses = [
    'form-input',
    inputSize === 'sm' && 'form-input-sm',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="input-with-eye">
      <input
        type={showPassword ? 'text' : 'password'}
        className={inputClasses}
        {...props}
      />
      <button
        type="button"
        className="btn-eye"
        onClick={() => setShowPassword(!showPassword)}
        title={showPassword ? 'Hide' : 'Show'}
      >
        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}
