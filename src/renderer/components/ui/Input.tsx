import type { InputHTMLAttributes } from 'react';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
  inputSize?: 'default' | 'sm';
}

export default function Input({
  error = false,
  inputSize = 'default',
  className = '',
  ...props
}: InputProps) {
  const classes = [
    'form-input',
    inputSize === 'sm' && 'form-input-sm',
    error && 'form-input-error',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return <input className={classes} {...props} />;
}
