import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { useAuth } from '../contexts/AuthContext';
import { healthDataService } from '../services/healthData';
import { toast } from 'react-hot-toast';
import { ObservationInput, PatientProfile } from '../types';

type Tab = 'bp' | 'glucose' | 'temperature' | 'sleep';

function localDateTimeValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

const MEAL_CONTEXTS = [
  { value: '', label: 'Not recorded' },
  { value: 'fasting', label: 'Fasting' },
  { value: 'before meal', label: 'Before a meal' },
  { value: 'after meal', label: 'After a meal' },
  { value: 'bedtime', label: 'Bedtime' },
];

interface DraftProps {
  accountId: string;
  profile: PatientProfile;
}

/**
 * The draft lives inside a component keyed by account + profile. Switching
 * patient remounts this form, so one person's unfinished numbers can never be
 * submitted against another person's profile.
 */
const TrackVitalsForm: React.FC<DraftProps> = ({ accountId, profile }) => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<Tab>('bp');
  const [isLoading, setIsLoading] = useState(false);
  const [measuredAt, setMeasuredAt] = useState(localDateTimeValue(new Date()));

  const [bpSystolic, setBpSystolic] = useState('');
  const [bpDiastolic, setBpDiastolic] = useState('');
  const [pulse, setPulse] = useState('');
  const [glucose, setGlucose] = useState('');
  const [glucoseMealContext, setGlucoseMealContext] = useState('');
  const [temperature, setTemperature] = useState('');
  const [sleepQuality, setSleepQuality] = useState<number | null>(null);
  const [notes, setNotes] = useState('');

  const [bpError, setBpError] = useState('');
  const [glucoseError, setGlucoseError] = useState('');
  const [temperatureError, setTemperatureError] = useState('');
  const [sleepError, setSleepError] = useState('');

  const validateBloodPressure = (systolic: string, diastolic: string, pulseRate: string) => {
    if (!systolic || !diastolic) return 'Please enter both systolic and diastolic values';

    const sys = Number(systolic);
    const dia = Number(diastolic);

    if (!Number.isInteger(sys) || !Number.isInteger(dia)) return 'Please enter whole numbers';
    if (sys < 50 || sys > 300) return 'Systolic pressure should be between 50-300';
    if (dia < 30 || dia > 200) return 'Diastolic pressure should be between 30-200';
    if (sys <= dia) return 'Systolic pressure should be higher than diastolic';

    if (pulseRate) {
      const rate = Number(pulseRate);
      if (!Number.isInteger(rate) || rate < 20 || rate > 250) {
        return 'Pulse should be a whole number between 20-250';
      }
    }

    return '';
  };

  const validateGlucose = (value: string) => {
    if (!value) return 'Please enter a glucose value';

    const glucoseValue = Number(value);
    if (!Number.isFinite(glucoseValue)) return 'Please enter a valid number';
    if (glucoseValue < 20 || glucoseValue > 600) {
      return 'Glucose value should be between 20-600 mg/dL';
    }

    return '';
  };

  const validateTemperature = (value: string) => {
    if (!value) return 'Please enter a temperature';

    const temperatureValue = Number(value);
    if (!Number.isFinite(temperatureValue)) return 'Please enter a valid number';
    if (temperatureValue < 30 || temperatureValue > 45) {
      return 'Temperature should be between 30-45 °C';
    }

    return '';
  };

  const validateSleep = (value: number | null) => {
    if (value === null) return 'Please choose a sleep quality from 1 to 5';
    return '';
  };

  const resetForm = () => {
    setBpSystolic('');
    setBpDiastolic('');
    setPulse('');
    setGlucose('');
    setGlucoseMealContext('');
    setTemperature('');
    setSleepQuality(null);
    setNotes('');
    setBpError('');
    setGlucoseError('');
    setTemperatureError('');
    setSleepError('');
    setMeasuredAt(localDateTimeValue(new Date()));
  };

  const handleSubmit = async () => {
    if (profile.role === 'viewer') {
      toast.error('You have view-only access to this profile');
      return;
    }

    let payload: ObservationInput;
    const measuredIso = new Date(measuredAt).toISOString();

    if (activeTab === 'bp') {
      const validation = validateBloodPressure(bpSystolic, bpDiastolic, pulse);
      setBpError(validation);
      if (validation) {
        toast.error(validation);
        return;
      }

      payload = {
        kind: 'blood_pressure',
        measuredAt: measuredIso,
        bpSystolic: Number(bpSystolic),
        bpDiastolic: Number(bpDiastolic),
        pulse: pulse ? Number(pulse) : null,
        notes: notes.trim() || null,
      };
    } else if (activeTab === 'glucose') {
      const validation = validateGlucose(glucose);
      setGlucoseError(validation);
      if (validation) {
        toast.error(validation);
        return;
      }

      payload = {
        kind: 'glucose',
        measuredAt: measuredIso,
        glucose: Number(glucose),
        glucoseMealContext: glucoseMealContext || null,
        notes: notes.trim() || null,
      };
    } else if (activeTab === 'temperature') {
      const validation = validateTemperature(temperature);
      setTemperatureError(validation);
      if (validation) {
        toast.error(validation);
        return;
      }

      payload = {
        kind: 'temperature',
        measuredAt: measuredIso,
        temperatureCelsius: Number(temperature),
        notes: notes.trim() || null,
      };
    } else {
      const validation = validateSleep(sleepQuality);
      setSleepError(validation);
      if (validation) {
        toast.error(validation);
        return;
      }

      payload = {
        kind: 'sleep_quality',
        measuredAt: measuredIso,
        sleepQuality: sleepQuality as number,
        notes: notes.trim() || null,
      };
    }

    setIsLoading(true);

    try {
      const observation = await healthDataService.addObservation(
        { accountId, profileId: profile.id },
        profile.role,
        payload
      );

      if (observation.authorName === 'Waiting to sync') {
        toast.success('Saved on this device. It will sync when you are online.');
      } else {
        toast.success('Reading saved');
      }

      resetForm();
      navigate('/');
    } catch (error) {
      // Keep every draft value in place so the carer can retry.
      toast.error(
        error instanceof Error ? error.message : 'Failed to save the reading'
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="p-4 max-w-md mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-2">Track Vitals</h1>
      <p className="text-gray-600 mb-6">Recording for {profile.displayName}</p>

      <div className="flex border-b border-gray-200 mb-6 overflow-x-auto">
        {[
          { id: 'bp', label: 'Blood Pressure' },
          { id: 'glucose', label: 'Glucose' },
          { id: 'temperature', label: 'Temperature' },
          { id: 'sleep', label: 'Sleep' },
        ].map((tab) => (
          <button
            key={tab.id}
            className={`py-3 px-4 font-medium text-sm whitespace-nowrap ${
              activeTab === tab.id
                ? 'text-blue-600 border-b-2 border-blue-600'
                : 'text-gray-500 hover:text-gray-700'
            }`}
            onClick={() => setActiveTab(tab.id as Tab)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="space-y-6">
        <div>
          <label htmlFor="measured-at" className="block text-sm font-medium text-gray-700 mb-1">
            Measured at
          </label>
          <input
            id="measured-at"
            type="datetime-local"
            value={measuredAt}
            onChange={(event) => setMeasuredAt(event.target.value)}
            className="w-full p-3 border border-gray-300 rounded-lg text-lg"
            required
          />
        </div>

        {activeTab === 'bp' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Systolic (Top #)
                </label>
                <input
                  type="number"
                  value={bpSystolic}
                  onChange={(event) => {
                    setBpSystolic(event.target.value);
                    setBpError(validateBloodPressure(event.target.value, bpDiastolic, pulse));
                  }}
                  className={`w-full p-3 border rounded-lg text-lg ${
                    bpError ? 'border-red-500' : 'border-gray-300'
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
                  onChange={(event) => {
                    setBpDiastolic(event.target.value);
                    setBpError(validateBloodPressure(bpSystolic, event.target.value, pulse));
                  }}
                  className={`w-full p-3 border rounded-lg text-lg ${
                    bpError ? 'border-red-500' : 'border-gray-300'
                  }`}
                  placeholder="80"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Pulse (optional, bpm)
              </label>
              <input
                type="number"
                value={pulse}
                onChange={(event) => {
                  setPulse(event.target.value);
                  setBpError(
                    validateBloodPressure(bpSystolic, bpDiastolic, event.target.value)
                  );
                }}
                className="w-full p-3 border border-gray-300 rounded-lg text-lg"
                placeholder="70"
              />
            </div>

            {bpError && <div className="text-red-500 text-sm">{bpError}</div>}
            <div className="text-sm text-gray-500">
              <p>Normal: Less than 120/80</p>
              <p>Elevated: 120-129 and less than 80</p>
            </div>
          </div>
        )}

        {activeTab === 'glucose' && (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Glucose (mg/dL)
              </label>
              <input
                type="number"
                value={glucose}
                onChange={(event) => {
                  setGlucose(event.target.value);
                  setGlucoseError(validateGlucose(event.target.value));
                }}
                className={`w-full p-3 border rounded-lg text-lg ${
                  glucoseError ? 'border-red-500' : 'border-gray-300'
                }`}
                placeholder="95"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Meal context (optional)
              </label>
              <select
                value={glucoseMealContext}
                onChange={(event) => setGlucoseMealContext(event.target.value)}
                className="w-full p-3 border border-gray-300 rounded-lg text-lg bg-white"
              >
                {MEAL_CONTEXTS.map((context) => (
                  <option key={context.value} value={context.value}>
                    {context.label}
                  </option>
                ))}
              </select>
            </div>

            {glucoseError && <div className="text-red-500 text-sm">{glucoseError}</div>}
          </div>
        )}

        {activeTab === 'temperature' && (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Temperature (°C)
              </label>
              <input
                type="number"
                step="0.1"
                value={temperature}
                onChange={(event) => {
                  setTemperature(event.target.value);
                  setTemperatureError(validateTemperature(event.target.value));
                }}
                className={`w-full p-3 border rounded-lg text-lg ${
                  temperatureError ? 'border-red-500' : 'border-gray-300'
                }`}
                placeholder="36.6"
              />
            </div>
            {temperatureError && (
              <div className="text-red-500 text-sm">{temperatureError}</div>
            )}
          </div>
        )}

        {activeTab === 'sleep' && (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Last night&apos;s sleep quality
              </label>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setSleepQuality(value);
                      setSleepError('');
                    }}
                    className={`p-4 rounded-lg border text-lg font-medium ${
                      sleepQuality === value
                        ? 'bg-blue-100 border-blue-500 text-blue-700'
                        : 'bg-white border-gray-300 text-gray-700'
                    }`}
                  >
                    {value}
                  </button>
                ))}
              </div>
              <div className="flex justify-between text-xs text-gray-500 mt-1">
                <span>1 = very poor</span>
                <span>5 = very good</span>
              </div>
            </div>
            {sleepError && <div className="text-red-500 text-sm">{sleepError}</div>}
          </div>
        )}

        <div>
          <label htmlFor="notes" className="block text-sm font-medium text-gray-700 mb-1">
            Notes (optional)
          </label>
          <textarea
            id="notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            className="w-full p-3 border border-gray-300 rounded-lg"
            rows={3}
            maxLength={1000}
            placeholder="Anything worth remembering about this reading"
          />
        </div>

        <Button
          onClick={handleSubmit}
          className="w-full py-4 text-lg"
          disabled={isLoading}
        >
          {isLoading ? 'Saving...' : 'Save Reading'}
        </Button>
      </div>
    </div>
  );
};

const TrackVitals: React.FC = () => {
  const { user, activeProfile } = useAuth();

  if (!user) {
    return null;
  }

  if (!activeProfile) {
    return (
      <div className="p-4 text-center">
        <h1 className="text-2xl font-bold text-gray-900 mb-4">No profile selected</h1>
        <p className="text-gray-600 mb-4">Create or join a patient profile first.</p>
        <Link
          to="/"
          className="inline-block bg-blue-600 text-white px-6 py-3 rounded-lg font-medium hover:bg-blue-700"
        >
          Go to Dashboard
        </Link>
      </div>
    );
  }

  if (activeProfile.role === 'viewer') {
    return (
      <div className="p-4 max-w-md mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-4">
          {activeProfile.displayName}
        </h1>
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-6 text-center">
          <p className="text-gray-700">
            You have view-only access to this profile, so new readings cannot be added
            from this account.
          </p>
          <Link
            to="/reports"
            className="mt-4 inline-block bg-blue-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-blue-700"
          >
            View reports
          </Link>
        </div>
      </div>
    );
  }

  return (
    <TrackVitalsForm
      key={`${user.id}:${activeProfile.id}`}
      accountId={user.id}
      profile={activeProfile}
    />
  );
};

export default TrackVitals;
