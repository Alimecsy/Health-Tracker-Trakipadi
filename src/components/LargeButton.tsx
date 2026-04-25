// components/LargeButton.tsx
import React from 'react';
import { cn } from '../utils/cn';

interface LargeButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost';
  size?: 'md' | 'lg' | 'xl';
  icon?: React.ReactNode;
}

const LargeButton: React.FC<LargeButtonProps> = ({
  children,
  className,
  variant = 'primary',
  size = 'lg',
  icon,
  ...props
}) => {
  const baseClasses = 'inline-flex items-center justify-center font-medium rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none';

  const variantClasses = {
    primary: 'bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500',
    secondary: 'bg-gray-100 text-gray-900 hover:bg-gray-200 focus:ring-gray-500',
    outline: 'border border-gray-300 bg-white text-gray-900 hover:bg-gray-50 focus:ring-gray-500',
    ghost: 'bg-transparent text-gray-900 hover:bg-gray-100 focus:ring-gray-500',
  };

  const sizeClasses = {
    md: 'h-12 px-6 text-base',
    lg: 'h-14 px-8 text-lg',  // Standard for elderly users
    xl: 'h-16 px-10 text-xl', // Extra large for those with motor challenges
  };

  const classes = cn(
    baseClasses,
    variantClasses[variant as keyof typeof variantClasses],
    sizeClasses[size as keyof typeof sizeClasses],
    className
  );

  return (
    <button
      className={classes}
      style={{ minHeight: '56px' }} // Ensure minimum touch target
      {...props}
    >
      {icon && <span className="mr-2">{icon}</span>}
      {children}
    </button>
  );
};

export { LargeButton };