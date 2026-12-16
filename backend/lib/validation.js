const { z } = require('zod');
const { HttpError } = require('./errors');

const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(200),
  })
  .strict();

const createProfileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(200),
  })
  .strict();

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function isRealDateOnly(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const wakingDate = z
  .string()
  .refine(isRealDateOnly, 'Waking date must be a real date in YYYY-MM-DD form');

const glucoseMealContext = z
  .enum(['fasting', 'has_eaten'])
  .nullish()
  .transform((value) => value ?? null);

const commonObservationFields = {
  measuredAt: z.string().datetime({ offset: true }),
  notes: z.string().trim().max(1000).nullish().transform((value) => (value ? value : null)),
  clientObservationId: z.string().uuid().optional(),
};

const bloodPressureObservation = z
  .object({
    kind: z.literal('blood_pressure'),
    ...commonObservationFields,
    bpSystolic: z.number().int().min(50).max(300),
    bpDiastolic: z.number().int().min(30).max(200),
    pulse: z.number().int().min(20).max(250).nullish(),
  })
  .strict();

const glucoseObservation = z
  .object({
    kind: z.literal('glucose'),
    ...commonObservationFields,
    glucose: z.number().min(20).max(600),
    glucoseMealContext,
  })
  .strict();

const temperatureObservation = z
  .object({
    kind: z.literal('temperature'),
    ...commonObservationFields,
    temperatureCelsius: z.number().min(30).max(45),
  })
  .strict();

const sleepQualityObservation = z
  .object({
    kind: z.literal('sleep_quality'),
    ...commonObservationFields,
    // measuredAt is when the entry was captured; wakingDate is the morning
    // the reported night belongs to. They are deliberately separate.
    wakingDate,
    sleepQuality: z.number().int().min(1).max(5),
  })
  .strict();

const observationSchema = z
  .discriminatedUnion('kind', [
    bloodPressureObservation,
    glucoseObservation,
    temperatureObservation,
    sleepQualityObservation,
  ])
  .superRefine((value, ctx) => {
    if (value.kind === 'blood_pressure' && value.bpSystolic <= value.bpDiastolic) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Systolic pressure must be higher than diastolic pressure',
        path: ['bpSystolic'],
      });
    }
  });

function parseBoundary(value, endOfDay, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new HttpError(400, `Invalid ${label}`, 'invalid_date_range');
  }

  if (DATE_ONLY.test(value)) {
    if (!isRealDateOnly(value)) {
      throw new HttpError(400, `Invalid ${label}`, 'invalid_date_range');
    }
    // A date-only filter means that calendar day in the pilot's zone. The
    // client sends exact ISO boundaries, but this keeps direct API callers on
    // the same local-day semantics instead of shifting by the UTC offset.
    return endOfDay
      ? new Date(`${value}T23:59:59.999+01:00`)
      : new Date(`${value}T00:00:00+01:00`);
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(400, `Invalid ${label}`, 'invalid_date_range');
  }
  return date;
}

function parseDateRange(query) {
  const start = query.startDate ? parseBoundary(query.startDate, false, 'startDate') : null;
  const end = query.endDate ? parseBoundary(query.endDate, true, 'endDate') : null;

  if (start && end && start > end) {
    throw new HttpError(400, 'startDate must be before endDate', 'invalid_date_range');
  }

  return { start, end };
}

module.exports = {
  loginSchema,
  createProfileSchema,
  observationSchema,
  parseDateRange,
};
