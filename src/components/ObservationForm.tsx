import React, { useEffect, useId, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { healthDataService } from '../services/healthData';
import { Observation, ObservationInput, ObservationKind, PatientProfile } from '../types';
import {
  nowInputValue,
  SLEEP_QUALITY_LABELS,
  todayDateKey,
  zonedDateTimeToIso,
  zonedInputValue,
} from '../utils/time';

interface ObservationFormProps {
  profile: PatientProfile;
  kind: ObservationKind;
  /** Present when correcting a saved reading or one waiting to sync. */
  observation?: Observation;
  onSaved: (observation: Observation) => void;
  onCancel: () => void;
}

const KIND_TITLES: Record<ObservationKind, string> = {
  blood_pressure: 'Blood pressure',
  glucose: 'Blood sugar',
  temperature: 'Temperature',
  sleep_quality: 'Sleep',
};

const inputClass =
  'w-full min-h-[60px] rounded-xl border-2 border-gray-300 bg-white px-4 py-3 text-2xl font-semibold text-gray-900 focus:border-blue-700 focus:outline-none focus:ring-4 focus:ring-blue-100';
const labelClass = 'block text-lg font-bold text-gray-900 mb-2';
const hintClass = 'mt-2 text-base text-gray-600';

function optionClass(selected: boolean): string {
  return [
    'flex w-full items-center gap-4 rounded-xl border-2 px-4 py-4 text-left',
    'min-h-[64px] cursor-pointer',
    selected
      ? 'border-blue-700 bg-blue-50 text-blue-900'
      : 'border-gray-300 bg-white text-gray-900',
    'focus-within:ring-4 focus-within:ring-blue-100',
  ].join(' ');
}

export const ObservationForm: React.FC<ObservationFormProps> = ({
  profile,
  kind,
  observation,
  onSaved,
  onCancel,
}) => {
  const { user } = useAuth();
  const idPrefix = useId();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const isEditing = Boolean(observation);
  const isPending = Boolean(observation?.id.startsWith('local_'));
  const today = useMemo(() => todayDateKey(), []);

  const [timeInput, setTimeInput] = useState(() =>
    observation
      ? zonedInputValue(observation.measuredAt)
      : nowInputValue()
  );
  const [timeTouched, setTimeTouched] = useState(Boolean(observation));
  const [wakingDate, setWakingDate] = useState(
    () => observation?.wakingDate ?? today
  );

  const [bpSystolic, setBpSystolic] = useState(
    observation?.bpSystolic === null || observation?.bpSystolic === undefined
      ? ''
      : String(observation.bpSystolic)
  );
  const [bpDiastolic, setBpDiastolic] = useState(
    observation?.bpDiastolic === null || observation?.bpDiastolic === undefined
      ? ''
      : String(observation.bpDiastolic)
  );
  const [pulse, setPulse] = useState(
    observation?.pulse === null || observation?.pulse === undefined
      ? ''
      : String(observation.pulse)
  );
  const [glucose, setGlucose] = useState(
    observation?.glucose === null || observation?.glucose === undefined
      ? ''
      : String(observation.glucose)
  );
  const [glucoseContext, setGlucoseContext] = useState<
    '' | 'fasting' | 'has_eaten'
  >(() => {
    if (observation?.glucoseMealContext === 'fasting') return 'fasting';
    if (observation?.glucoseMealContext === 'has_eaten') return 'has_eaten';
    return '';
  });
  const [temperature, setTemperature] = useState(
    observation?.temperatureCelsius === null ||
      observation?.temperatureCelsius === undefined
      ? ''
      : String(observation.temperatureCelsius)
  );
  const [sleepQuality, setSleepQuality] = useState<number | null>(
    observation?.sleepQuality ?? null
  );
  const [notes, setNotes] = useState(observation?.notes ?? '');

  // A new reading is stamped with the time it is actually saved. Keep the
  // visible value current until the user edits it.
  useEffect(() => {
    if (kind === 'sleep_quality' || timeTouched) return;

    const timer = window.setInterval(() => setTimeInput(nowInputValue()), 30000);
    return () => window.clearInterval(timer);
  }, [kind, timeTouched]);

  const title = KIND_TITLES[kind];
  const actionLabel = isEditing ? 'Save change' : 'Save reading';

  const validate = (): string => {
    if (kind === 'blood_pressure') {
      if (!bpSystolic || !bpDiastolic) {
        return 'Please enter both the top and bottom blood pressure numbers.';
      }

      const systolic = Number(bpSystolic);
      const diastolic = Number(bpDiastolic);

      if (!Number.isInteger(systolic) || !Number.isInteger(diastolic)) {
        return 'Please enter whole numbers for blood pressure.';
      }
      if (systolic < 50 || systolic > 300) {
        return 'The top number should be between 50 and 300.';
      }
      if (diastolic < 30 || diastolic > 200) {
        return 'The bottom number should be between 30 and 200.';
      }
      if (systolic <= diastolic) {
        return 'The top number must be higher than the bottom number.';
      }
      if (pulse) {
        const rate = Number(pulse);
        if (!Number.isInteger(rate) || rate < 20 || rate > 250) {
          return 'Pulse should be a whole number between 20 and 250.';
        }
      }
    }

    if (kind === 'glucose') {
      if (!glucose) return 'Please enter the blood sugar number.';
      const value = Number(glucose);
      if (!Number.isFinite(value) || value < 20 || value > 600) {
        return 'Blood sugar should be between 20 and 600 mg/dL.';
      }
    }

    if (kind === 'temperature') {
      if (!temperature) return 'Please enter the temperature.';
      const value = Number(temperature);
      if (!Number.isFinite(value) || value < 30 || value > 45) {
        return 'Temperature should be between 30 and 45 °C.';
      }
    }

    if (kind === 'sleep_quality') {
      if (sleepQuality === null) {
        return 'Please choose how last night’s sleep was.';
      }
      if (!wakingDate) return 'Please choose the morning this sleep was for.';
      if (wakingDate > today) {
        return 'The waking date cannot be in the future.';
      }
    }

    if (kind !== 'sleep_quality') {
      try {
        const measured = new Date(zonedDateTimeToIso(timeInput));
        if (measured.getTime() > Date.now() + 2 * 60 * 1000) {
          return 'The measurement time cannot be in the future.';
        }
      } catch {
        return 'Please enter a valid measurement date and time.';
      }
    }

    return '';
  };

  const buildPayload = (): ObservationInput => {
    const measuredAt =
      kind === 'sleep_quality'
        ? observation?.measuredAt ?? new Date().toISOString()
        : timeTouched
          ? zonedDateTimeToIso(timeInput)
          : new Date().toISOString();

    const common = {
      measuredAt,
      notes: notes.trim() || null,
      clientObservationId: observation?.clientObservationId ?? undefined,
    };

    if (kind === 'blood_pressure') {
      return {
        ...common,
        kind,
        bpSystolic: Number(bpSystolic),
        bpDiastolic: Number(bpDiastolic),
        pulse: pulse ? Number(pulse) : null,
      };
    }

    if (kind === 'glucose') {
      return {
        ...common,
        kind,
        glucose: Number(glucose),
        glucoseMealContext: glucoseContext || null,
      };
    }

    if (kind === 'temperature') {
      return {
        ...common,
        kind,
        temperatureCelsius: Number(temperature),
      };
    }

    return {
      ...common,
      kind: 'sleep_quality',
      wakingDate,
      sleepQuality: sleepQuality as number,
    };
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!user) return;

    if (profile.role === 'viewer') {
      setError('You have view-only access to this patient.');
      return;
    }

    const validation = validate();
    if (validation) {
      setError(validation);
      toast.error(validation);
      return;
    }

    setError('');
    setIsSaving(true);

    try {
      const payload = buildPayload();
      const saved = observation
        ? await healthDataService.updateObservation(
            { accountId: user.id, profileId: profile.id },
            observation,
            payload
          )
        : await healthDataService.addObservation(
            { accountId: user.id, profileId: profile.id },
            profile.role,
            payload
          );

      const status = healthDataService.getStatus(user.id, saved);

      if (isPending) {
        toast.success('Change saved on this device.');
      } else if (status.state === 'failed') {
        toast.error(
          'Saved on this device, but it needs attention before it can sync.'
        );
      } else if (status.state === 'pending') {
        toast.success('Saved on this device. It will sync when you are online.');
      } else if (isEditing) {
        toast.success('Reading updated');
      } else {
        toast.success('Reading saved');
      }

      onSaved(saved);
    } catch (err) {
      // Every entered value stays in the form so it can be retried.
      const message =
        err instanceof Error ? err.message : 'Could not save the reading';
      setError(message);
      toast.error(message);
    } finally {
      setIsSaving(false);
    }
  };

  const timeId = `${idPrefix}-time`;
  const wakingId = `${idPrefix}-waking-date`;
  const systolicId = `${idPrefix}-systolic`;
  const diastolicId = `${idPrefix}-diastolic`;
  const pulseId = `${idPrefix}-pulse`;
  const glucoseId = `${idPrefix}-glucose`;
  const temperatureId = `${idPrefix}-temperature`;
  const notesId = `${idPrefix}-notes`;

  return (
    <form onSubmit={handleSubmit} className="space-y-7" noValidate>
      <div className="rounded-xl border-2 border-blue-200 bg-blue-50 p-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-blue-800">
          {isEditing ? 'Correcting a reading for' : 'Recording for'}
        </p>
        <p className="text-2xl font-bold text-blue-950">{profile.displayName}</p>
      </div>

      <div>
        <h1 className="text-3xl font-bold text-gray-900">{title}</h1>
        {isEditing && (
          <p className="mt-1 text-base text-gray-600">
            Change anything that was entered incorrectly, then save.
          </p>
        )}
      </div>

      {kind !== 'sleep_quality' && (
        <div>
          <label htmlFor={timeId} className={labelClass}>
            When was it measured?
          </label>
          <div className="flex gap-3">
            <input
              id={timeId}
              type="datetime-local"
              value={timeInput}
              onChange={(event) => {
                setTimeInput(event.target.value);
                setTimeTouched(true);
              }}
              className={`${inputClass} flex-1`}
              required
            />
            <button
              type="button"
              onClick={() => {
                setTimeInput(nowInputValue());
                setTimeTouched(true);
              }}
              className="min-h-[60px] shrink-0 rounded-xl border-2 border-gray-300 bg-white px-5 text-lg font-bold text-gray-900 focus:outline-none focus:ring-4 focus:ring-blue-100"
            >
              Now
            </button>
          </div>
          <p className={hintClass}>
            Already set to now, in Lagos time. Change it for a reading taken
            earlier.
          </p>
        </div>
      )}

      {kind === 'blood_pressure' && (
        <div className="space-y-5">
          <div>
            <label htmlFor={systolicId} className={labelClass}>
              Top number (systolic) <span className="text-base text-gray-600">mmHg</span>
            </label>
            <input
              id={systolicId}
              type="number"
              inputMode="numeric"
              value={bpSystolic}
              onChange={(event) => setBpSystolic(event.target.value)}
              className={inputClass}
              placeholder="120"
            />
          </div>

          <div>
            <label htmlFor={diastolicId} className={labelClass}>
              Bottom number (diastolic){' '}
              <span className="text-base text-gray-600">mmHg</span>
            </label>
            <input
              id={diastolicId}
              type="number"
              inputMode="numeric"
              value={bpDiastolic}
              onChange={(event) => setBpDiastolic(event.target.value)}
              className={inputClass}
              placeholder="80"
            />
          </div>

          <div>
            <label htmlFor={pulseId} className={labelClass}>
              Pulse <span className="text-base text-gray-600">bpm · optional</span>
            </label>
            <input
              id={pulseId}
              type="number"
              inputMode="numeric"
              value={pulse}
              onChange={(event) => setPulse(event.target.value)}
              className={inputClass}
              placeholder="70"
            />
          </div>
        </div>
      )}

      {kind === 'glucose' && (
        <div className="space-y-6">
          <div>
            <label htmlFor={glucoseId} className={labelClass}>
              Blood sugar <span className="text-base text-gray-600">mg/dL</span>
            </label>
            <input
              id={glucoseId}
              type="number"
              inputMode="decimal"
              step="0.1"
              value={glucose}
              onChange={(event) => setGlucose(event.target.value)}
              className={inputClass}
              placeholder="95"
            />
          </div>

          <fieldset>
            <legend className={labelClass}>When was this taken?</legend>
            <p className="-mt-1 mb-3 text-base text-gray-600">
              Choose one. If you are not sure, leave it as Unknown.
            </p>

            <div className="space-y-3">
              {[
                {
                  value: 'fasting' as const,
                  label: 'Fasting',
                  description: 'No food yet',
                },
                {
                  value: 'has_eaten' as const,
                  label: 'Has eaten',
                  description: 'Food since waking',
                },
                {
                  value: '' as const,
                  label: 'Unknown',
                  description: 'Not sure',
                },
              ].map((option) => (
                <label key={option.label} className={optionClass(glucoseContext === option.value)}>
                  <input
                    type="radio"
                    name={`${idPrefix}-glucose-context`}
                    value={option.value}
                    checked={glucoseContext === option.value}
                    onChange={() => setGlucoseContext(option.value)}
                    className="sr-only"
                  />
                  <span className="flex-1">
                    <span className="block text-xl font-bold">{option.label}</span>
                    <span className="block text-base text-gray-600">
                      {option.description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      )}

      {kind === 'temperature' && (
        <div>
          <label htmlFor={temperatureId} className={labelClass}>
            Temperature <span className="text-base text-gray-600">°C</span>
          </label>
          <input
            id={temperatureId}
            type="number"
            inputMode="decimal"
            step="0.1"
            value={temperature}
            onChange={(event) => setTemperature(event.target.value)}
            className={inputClass}
            placeholder="36.6"
          />
        </div>
      )}

      {kind === 'sleep_quality' && (
        <div className="space-y-6">
          <div>
            <label htmlFor={wakingId} className={labelClass}>
              Morning this sleep was for
            </label>
            <input
              id={wakingId}
              type="date"
              value={wakingDate}
              max={today}
              onChange={(event) => setWakingDate(event.target.value)}
              className={inputClass}
              required
            />
            <p className={hintClass}>
              Use today for last night’s sleep. Choose an earlier date if you are
              catching up.
            </p>
          </div>

          <fieldset>
            <legend className="text-2xl font-bold text-gray-900">
              How was last night’s sleep?
            </legend>
            <div className="mt-4 space-y-3">
              {[1, 2, 3, 4, 5].map((value) => (
                <label
                  key={value}
                  className={optionClass(sleepQuality === value)}
                >
                  <input
                    type="radio"
                    name={`${idPrefix}-sleep-quality`}
                    value={value}
                    checked={sleepQuality === value}
                    onChange={() => setSleepQuality(value)}
                    className="sr-only"
                  />
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xl font-bold">
                    {value}
                  </span>
                  <span className="text-xl font-semibold">
                    {SLEEP_QUALITY_LABELS[value]}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      )}

      <div>
        <label htmlFor={notesId} className={labelClass}>
          Note <span className="text-base text-gray-600">optional</span>
        </label>
        <textarea
          id={notesId}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          className="w-full rounded-xl border-2 border-gray-300 bg-white px-4 py-3 text-lg text-gray-900 focus:border-blue-700 focus:outline-none focus:ring-4 focus:ring-blue-100"
          rows={2}
          maxLength={1000}
          placeholder="Anything worth remembering"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-lg font-semibold text-red-800"
        >
          {error}
        </div>
      )}

      <div className="space-y-3 pb-4">
        <button
          type="submit"
          disabled={isSaving}
          className="flex min-h-[68px] w-full items-center justify-center rounded-xl bg-blue-700 px-6 text-xl font-bold text-white hover:bg-blue-800 focus:outline-none focus:ring-4 focus:ring-blue-200 disabled:opacity-60"
        >
          {isSaving ? (
            <>
              <Loader2 className="mr-2 h-6 w-6 animate-spin" />
              Saving…
            </>
          ) : (
            actionLabel
          )}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[60px] w-full rounded-xl border-2 border-gray-300 bg-white px-6 text-lg font-semibold text-gray-800 hover:bg-gray-50 focus:outline-none focus:ring-4 focus:ring-blue-100"
        >
          Cancel
        </button>
      </div>
    </form>
  );
};
