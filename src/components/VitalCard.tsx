import React from 'react';
import { HeartPulse, AlertTriangle, CheckCircle } from 'lucide-react';

interface Vital {
  id: string;
  type: string;
  value: string;
  time: string;
  status: 'normal' | 'warning' | 'critical' | 'good';
}

interface VitalCardProps {
  vital: Vital;
}

const VitalCard: React.FC<VitalCardProps> = ({ vital }) => {
  const getStatusIcon = () => {
    switch (vital.status) {
      case 'normal':
        return <CheckCircle className="w-5 h-5 text-green-500" />;
      case 'warning':
        return <AlertTriangle className="w-5 h-5 text-yellow-500" />;
      case 'critical':
        return <AlertTriangle className="w-5 h-5 text-red-500" />;
      case 'good':
        return <CheckCircle className="w-5 h-5 text-green-500" />;
      default:
        return <HeartPulse className="w-5 h-5 text-blue-500" />;
    }
  };

  const getStatusColor = () => {
    switch (vital.status) {
      case 'normal':
        return 'bg-green-50 border-green-200 text-green-800';
      case 'warning':
        return 'bg-yellow-50 border-yellow-200 text-yellow-800';
      case 'critical':
        return 'bg-red-50 border-red-200 text-red-800';
      case 'good':
        return 'bg-green-50 border-green-200 text-green-800';
      default:
        return 'bg-blue-50 border-blue-200 text-blue-800';
    }
  };

  return (
    <div className="bg-white p-4 rounded-lg shadow-sm border border-gray-200">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-medium text-gray-900">{vital.type}</h3>
          <p className="text-lg font-semibold text-gray-900">{vital.value}</p>
          <p className="text-sm text-gray-500">{vital.time}</p>
        </div>
        <div className={`p-2 rounded-full ${getStatusColor()}`}>
          {getStatusIcon()}
        </div>
      </div>
    </div>
  );
};

export { VitalCard };