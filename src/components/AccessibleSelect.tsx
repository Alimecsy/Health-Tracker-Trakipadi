// components/AccessibleSelect.tsx
import React from 'react';
import { cn } from '../utils/cn';

interface AccessibleSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: { value: string; label: string }[];
}

const AccessibleSelect: React.FC<AccessibleSelectProps> = ({
  label,
  options,
  className,
  ...props
}) => {
  const selectClasses = cn(
    'flex h-14 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-lg ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
    className
  );

  return (
    <div>
      <label className="block text-lg font-medium text-gray-900 mb-2">
        {label}
      </label>
      <select
        className={selectClasses}
        style={{ minHeight: '56px' }}
        {...props}
      >
        {options.map((option: { value: string; label: string }) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
};

export { AccessibleSelect };