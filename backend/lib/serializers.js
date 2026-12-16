function observationFromRow(row) {
  return {
    id: row.id,
    profileId: row.profile_id,
    authorAccountId: row.author_account_id,
    authorName: row.author_name,
    kind: row.kind,
    measuredAt: row.measured_at.toISOString(),
    wakingDate: row.waking_date ?? null,
    notes: row.notes,
    bpSystolic: row.bp_systolic_mmhg,
    bpDiastolic: row.bp_diastolic_mmhg,
    pulse: row.pulse_bpm,
    glucose: row.glucose_mgdl === null ? null : Number(row.glucose_mgdl),
    glucoseMealContext: row.glucose_meal_context,
    temperatureCelsius:
      row.temperature_celsius === null ? null : Number(row.temperature_celsius),
    sleepQuality: row.sleep_quality,
    clientObservationId: row.client_observation_id,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function accountFromRow(row) {
  return {
    id: row.id,
    name: row.display_name,
    email: row.email,
  };
}

module.exports = { observationFromRow, accountFromRow };
