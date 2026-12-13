const express = require('express');
const { asyncHandler } = require('../lib/asyncHandler');
const { parseDateRange } = require('../lib/validation');
const { listObservationRows } = require('../lib/observations');

const router = express.Router({ mergeParams: true });

function average(values) {
  const numbers = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (numbers.length === 0) return null;
  const total = numbers.reduce((sum, value) => sum + value, 0);
  return Math.round((total / numbers.length) * 10) / 10;
}

function summarise(observations) {
  const byKind = (kind) => observations.filter((observation) => observation.kind === kind);

  return {
    total: observations.length,
    counts: {
      bloodPressure: byKind('blood_pressure').length,
      glucose: byKind('glucose').length,
      temperature: byKind('temperature').length,
      sleepQuality: byKind('sleep_quality').length,
    },
    averages: {
      bpSystolic: average(observations.map((observation) => observation.bpSystolic)),
      bpDiastolic: average(observations.map((observation) => observation.bpDiastolic)),
      pulse: average(observations.map((observation) => observation.pulse)),
      glucose: average(observations.map((observation) => observation.glucose)),
      temperatureCelsius: average(
        observations.map((observation) => observation.temperatureCelsius)
      ),
      sleepQuality: average(observations.map((observation) => observation.sleepQuality)),
    },
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { start, end } = parseDateRange(req.query);
    const observations = await listObservationRows(req.profile.id, {
      start,
      end,
      limit: 1000,
    });

    res.json({
      profile: req.profile,
      role: req.membership.role,
      range: {
        startDate: start ? start.toISOString() : null,
        endDate: end ? end.toISOString() : null,
      },
      summary: summarise(observations),
      observations,
    });
  })
);

module.exports = router;
