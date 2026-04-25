import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { useAuth } from '../contexts/AuthContext';
import { healthDataService } from '../services/healthData';
import { toast } from 'react-hot-toast';
import { UserVital } from '../types';

const TrackVitals: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<'bp' | 'glucose' | 'sleep' | 'meal'>('bp');
  const [isLoading, setIsLoading] = useState(false);

  // State for different vital inputs
  const [bpSystolic, setBpSystolic] = useState('');
  const [bpDiastolic, setBpDiastolic] = useState('');
  const [glucose, setGlucose] = useState('');
  const [sleepHours, setSleepHours] = useState('');
  const [appetite, setAppetite] = useState<'poor' | 'fair' | 'good' | 'excellent'>('good');
  const [mealType, setMealType] = useState<'breakfast' | 'lunch' | 'dinner' | 'snack'>('breakfast');
  const [notes, setNotes] = useState('');

  // Validation states
  const [bpError, setBpError] = useState('');
  const [glucoseError, setGlucoseError] = useState('');
  const [sleepError, setSleepError] = useState('');

  const validateBloodPressure = (systolic: string, diastolic: string) => {
    if (!systolic || !diastolic) {
      return 'Please enter both systolic and diastolic values';
    }

    const sys = parseInt(systolic);
    const dia = parseInt(diastolic);

    if (isNaN(sys) || isNaN(dia)) {
      return 'Please enter valid numbers';
    }

    if (sys < 50 || sys > 300) {
      return 'Systolic pressure should be between 50-300';
    }

    if (dia < 30 || dia > 200) {
      return 'Diastolic pressure should be between 30-200';
    }

    if (sys < dia) {
      return 'Systolic pressure should be higher than diastolic';
    }

    return '';
  };

  const validateGlucose = (value: string) => {
    if (!value) {
      return 'Please enter glucose value';
    }

    const glucoseValue = parseInt(value);
    if (isNaN(glucoseValue)) {
      return 'Please enter a valid number';
    }

    if (glucoseValue < 20 || glucoseValue > 600) {
      return 'Glucose value should be between 20-600 mg/dL';
    }

    return '';
  };

  const validateSleep = (value: string) => {
    if (!value) {
      return 'Please enter sleep hours';
    }

    const sleepValue = parseFloat(value);
    if (isNaN(sleepValue)) {
      return 'Please enter a valid number';
    }

    if (sleepValue < 0 || sleepValue > 24) {
      return 'Sleep hours should be between 0-24';
    }

    return '';
  };

  const handleBpChange = (systolic: string, diastolic: string) => {
    setBpSystolic(systolic);
    setBpDiastolic(diastolic);
    setBpError(validateBloodPressure(systolic, diastolic));
  };

  const handleGlucoseChange = (value: string) => {
    setGlucose(value);
    setGlucoseError(validateGlucose(value));
  };

  const handleSleepChange = (value: string) => {
    setSleepHours(value);
    setSleepError(validateSleep(value));
  };

  const handleSubmit = async () => {
    if (!user) {
      toast.error('Please log in to track vitals');
      navigate('/login');
      return;
    }

    // Validate inputs before submission
    if (activeTab === 'bp') {
      const bpValidation = validateBloodPressure(bpSystolic, bpDiastolic);
      if (bpValidation) {
        toast.error(bpValidation);
        return;
      }
    } else if (activeTab === 'glucose') {
      const glucoseValidation = validateGlucose(glucose);
      if (glucoseValidation) {
        toast.error(glucoseValidation);
        return;
      }
    } else if (activeTab === 'sleep') {
      const sleepValidation = validateSleep(sleepHours);
      if (sleepValidation) {
        toast.error(sleepValidation);
        return;
      }
    }

    setIsLoading(true);

    try {
      const vitalData: Omit<UserVital, 'id'> = {
        userId: user.id,
        date: new Date().toISOString(),
        notes
      };

      switch (activeTab) {
        case 'bp':
          vitalData.bpSystolic = parseInt(bpSystolic);
          vitalData.bpDiastolic = parseInt(bpDiastolic);
          break;

        case 'glucose':
          vitalData.glucose = parseInt(glucose);
          break;

        case 'sleep':
          vitalData.sleepHours = parseFloat(sleepHours);
          break;

        case 'meal':
          vitalData.appetite = appetite;
          vitalData.mealType = mealType;
          break;
      }

      await healthDataService.addVital(vitalData);
      toast.success('Vitals recorded successfully!');

      // Reset form
      setBpSystolic('');
      setBpDiastolic('');
      setGlucose('');
      setSleepHours('');
      setNotes('');
      setBpError('');
      setGlucoseError('');
      setSleepError('');

      navigate('/');
    } catch (error) {
      console.error('Error submitting vitals:', error);
      toast.error('Failed to save vitals. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="p-4 max-w-md mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Track Your Vitals</h1>

      {/* Tab Navigation */}
      <div className="flex border-b border-gray-200 mb-6">
        {[
          { id: 'bp', label: 'Blood Pressure' },
          { id: 'glucose', label: 'Glucose' },
          { id: 'sleep', label: 'Sleep' },
          { id: 'meal', label: 'Meal/Appetite' }
        ].map((tab) => (
          <button
            key={tab.id}
            className={`py-3 px-4 font-medium text-sm ${activeTab === tab.id
              ? 'text-blue-600 border-b-2 border-blue-600'
              : 'text-gray-500 hover:text-gray-700'
              }`}
            onClick={() => setActiveTab(tab.id as 'bp' | 'glucose' | 'sleep' | 'meal')}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="space-y-6">
        {activeTab === 'bp' && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">Blood Pressure</h2>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Systolic (Top #)
                </label>
                <input
                  type="number"
                  value={bpSystolic}
                  onChange={(e) => handleBpChange(e.target.value, bpDiastolic)}
                  className={`w-full p-3 border rounded-lg text-lg ${bpError ? 'border-red-500' : 'border-gray-300'
                    }`}
                  placeholder="120"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Diastolic (Bottom #)
                </label>
                <input
                  type="number"
                  value={bpDiastolic}
                  onChange={(e) => handleBpChange(bpSystolic, e.target.value)}
                  className={`w-full p-3 border rounded-lg text-lg ${bpError ? 'border-red-500' : 'border-gray-300'
                    }`}
                  placeholder="80"
                />
              </div>
            </div>
            {bpError && (
              <div className="text-red-500 text-sm">{bpError}</div>
            )}
            <div className="text-sm text-gray-500">
              <p>Normal: Less than 120/80</p>
              <p>Elevated: 120-129/less than 80</p>
            </div>
          </div>
        )}

        {activeTab === 'glucose' && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">Glucose Level</h2>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Glucose (mg/dL)
              </label>
              <input
                type="number"
                value={glucose}
                onChange={(e) => handleGlucoseChange(e.target.value)}
                className={`w-full p-3 border rounded-lg text-lg ${glucoseError ? 'border-red-500' : 'border-gray-300'
                  }`}
                placeholder="95"
              />
            </div>
            {glucoseError && (
              <div className="text-red-500 text-sm">{glucoseError}</div>
            )}
            <div className="text-sm text-gray-500">
              <p>Normal: 70-99 mg/dL (fasting)</p>
              <p>Pre-diabetes: 100-125 mg/dL (fasting)</p>
            </div>
          </div>
        )}

        {activeTab === 'sleep' && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">Sleep Hours</h2>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Hours Slept
              </label>
              <input
                type="number"
                step="0.5"
                value={sleepHours}
                onChange={(e) => handleSleepChange(e.target.value)}
                className={`w-full p-3 border rounded-lg text-lg ${sleepError ? 'border-red-500' : 'border-gray-300'
                  }`}
                placeholder="7.5"
              />
            </div>
            {sleepError && (
              <div className="text-red-500 text-sm">{sleepError}</div>
            )}
            <div className="text-sm text-gray-500">
              <p>Recommended: 7-9 hours for adults over 65</p>
            </div>
          </div>
        )}

        {activeTab === 'meal' && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900">Meal & Appetite</h2>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Meal Type
              </label>
              <select
                value={mealType}
                onChange={(e) => setMealType(e.target.value as 'breakfast' | 'lunch' | 'dinner' | 'snack')}
                className="w-full p-3 border border-gray-300 rounded-lg text-lg"
              >
                <option value="breakfast">Breakfast</option>
                <option value="lunch">Lunch</option>
                <option value="dinner">Dinner</option>
                <option value="snack">Snack</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Appetite Rating
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: 'poor', label: 'Poor' },
                  { value: 'fair', label: 'Fair' },
                  { value: 'good', label: 'Good' },
                  { value: 'excellent', label: 'Excellent' }
                ].map((rating) => (
                  <button
                    key={rating.value}
                    type="button"
                    className={`p-3 rounded-lg border ${appetite === rating.value
                      ? 'bg-blue-100 border-blue-500 text-blue-700'
                      : 'bg-white border-gray-300 text-gray-700'
                      }`}
                    onClick={() => setAppetite(rating.value as 'poor' | 'fair' | 'good' | 'excellent')}
                  >
                    {rating.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Notes
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full p-3 border border-gray-300 rounded-lg"
                rows={3}
                placeholder="How did you feel after eating?"
              />
            </div>
          </div>
        )}

        <Button
          onClick={handleSubmit}
          className="w-full py-4 text-lg"
          disabled={isLoading}
        >
          {isLoading ? 'Saving...' : 'Save Vitals'}
        </Button>
      </div>
    </div>
  );
};

export default TrackVitals;