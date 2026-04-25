// components/LargeInput.tsx
import React from 'react';
import { cn } from '../utils/cn';

const LargeInput: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({ className, type, ...props }) => {
  const classes = cn(
    'flex h-14 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-lg ring-offset-background file:border-0 file:bg-transparent file:text-lg file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
    className
  );

  return <input type={type} className={classes} style={{ minHeight: '56px' }} {...props} />;
};

export { LargeInput };