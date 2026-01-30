import type { ReactNode, HTMLAttributes } from 'react';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

interface CardTitleProps {
  children: ReactNode;
}

interface CardDescriptionProps extends HTMLAttributes<HTMLParagraphElement> {
  children: ReactNode;
}

interface CardContentProps {
  children: ReactNode;
}

function Card({ children, className = '', style, ...props }: CardProps) {
  return (
    <div className={`card ${className}`} style={style} {...props}>
      {children}
    </div>
  );
}

function CardTitle({ children }: CardTitleProps) {
  return <h2 className="card-title">{children}</h2>;
}

function CardDescription({ children, className = '', style, ...props }: CardDescriptionProps) {
  return <p className={`card-description ${className}`} style={style} {...props}>{children}</p>;
}

function CardContent({ children }: CardContentProps) {
  return <div className="card-content">{children}</div>;
}

Card.Title = CardTitle;
Card.Description = CardDescription;
Card.Content = CardContent;

export default Card;
