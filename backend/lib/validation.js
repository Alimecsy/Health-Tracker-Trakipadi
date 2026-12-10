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
    glucoseMealContext: z.string().trim().min(1).max(200).nullish(),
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

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseBoundary(value, endOfDay, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new HttpError(400, `Invalid ${label}`, 'invalid_date_range');
  }

  if (DATE_ONLY.test(value)) {
    const start = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== value) {
      throw new HttpError(400, `Invalid ${label}`, 'invalid_date_range');
    }
    return endOfDay ? new Date(`${value}T23:59:59.999Z`) : start;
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
