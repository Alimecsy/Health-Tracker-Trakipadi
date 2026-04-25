// components/AccessibleDatePicker.tsx
import React, { useState } from 'react';
import { format } from 'date-fns';
import { Calendar as CalendarIcon } from 'lucide-react';
import { cn } from '../utils/cn';
import { Button } from './ui/Button';

interface AccessibleDatePickerProps {
  value: Date;
  onChange: (date: Date) => void;
  minDate?: Date;
  maxDate?: Date;
  className?: string;
}

const AccessibleDatePicker: React.FC<AccessibleDatePickerProps> = ({
  value,
  onChange,
  minDate,
  maxDate,
  className
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newDate = new Date(e.target.value);
    if (!isNaN(newDate.getTime())) {
      onChange(newDate);
    }
  };

  const today = new Date();
  const minDateStr = minDate ? format(minDate, 'yyyy-MM-dd') : format(new Date(1900, 0, 1), 'yyyy-MM-dd');
  const maxDateStr = maxDate ? format(maxDate, 'yyyy-MM-dd') : format(new Date(today.getFullYear() + 1, today.getMonth(), today.getDate()), 'yyyy-MM-dd');

  return (
    <div className={cn('relative', className)}>
      <div className="flex items-center">
        <input
          type="date"
          value={format(value, 'yyyy-MM-dd')}
          onChange={handleDateChange}
          min={minDateStr}
          max={maxDateStr}
          className="flex h-14 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          style={{ minHeight: '56px' }}
          aria-label="Select date"
        />
        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={() => setIsOpen(!isOpen)}
          className="ml-2 h-14 px-4"
          aria-label={isOpen ? "Close calendar" : "Open calendar"}
          aria-expanded={isOpen}
        >
          <CalendarIcon className="w-6 h-6" />
        </Button>
      </div>

      {/* Visual calendar (simplified) */}
      {isOpen && (
        <div className="absolute z-10 mt-2 bg-white border border-gray-300 rounded-lg shadow-lg p-4 w-full">
          <div className="text-center font-medium mb-2">
            {format(value, 'MMMM yyyy')}
          </div>
          <div className="grid grid-cols-7 gap-1 text-xs">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day: string) => (
              <div key={day} className="py-1 font-medium text-gray-500">{day}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1 mt-1">
            {/* Calendar days would be generated here */}
            {Array.from({ length: 35 }).map((_, i: number) => {
              const day = i - 5; // Offset to start from the correct day
              const date = new Date(value.getFullYear(), value.getMonth(), day);
              const isCurrentMonth = date.getMonth() === value.getMonth();
              const isToday = date.toDateString() === new Date().toDateString();

              return (
                <button
                  key={i}
                  type="button"
                  className={cn(
                    'h-10 w-10 rounded-full text-sm',
                    isCurrentMonth ? 'text-gray-900' : 'text-gray-400',
                    isToday ? 'bg-blue-100 text-blue-600' : '',
                    value.getDate() === date.getDate() && isCurrentMonth
                      ? 'bg-blue-600 text-white'
                      : 'hover:bg-gray-100'
                  )}
                  onClick={() => {
                    onChange(date);
                    setIsOpen(false);
                  }}
                  aria-label={`Select ${format(date, 'MMMM d, yyyy')}`}
                >
                  {isCurrentMonth ? date.getDate() : ''}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export { AccessibleDatePicker };