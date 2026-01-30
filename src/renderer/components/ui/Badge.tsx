import type { HTMLAttributes, ReactNode } from 'react';

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'neutral' | 'success' | 'warning' | 'error' | 'info';
  size?: 'default' | 'sm';
  children: ReactNode;
}

export default function Badge({
  variant = 'neutral',
  size = 'default',
  className = '',
  children,
  ...props
}: BadgeProps) {
  const classes = [
    'badge',
    `badge-${variant}`,
    size === 'sm' && 'badge-sm',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes} {...props}>
      {children}
    </span>
  );
}
