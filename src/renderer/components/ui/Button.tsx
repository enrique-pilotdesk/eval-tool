import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'warning' | 'success';
  size?: 'default' | 'sm';
  icon?: boolean;
  children?: ReactNode;
}

export default function Button({
  variant = 'secondary',
  size = 'default',
  icon = false,
  className = '',
  children,
  ...props
}: ButtonProps) {
  const classes = [
    icon ? 'btn-icon' : 'btn',
    !icon && `btn-${variant}`,
    !icon && size === 'sm' && 'btn-sm',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button className={classes} {...props}>
      {children}
    </button>
  );
}
