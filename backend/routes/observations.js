const express = require('express');
const { HttpError } = require('../lib/errors');
const { asyncHandler } = require('../lib/asyncHandler');
const { observationSchema, parseDateRange } = require('../lib/validation');
const { canModifyObservation, isUuid, requireWriteAccess } = require('../lib/access');
const { observationFromRow } = require('../lib/serializers');
const {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  decodeCursor,
  getObservationRow,
  listObservationRowsPage,
  insertObservation,
  updateObservationRow,
  deleteObservationRow,
} = require('../lib/observations');

const router = express.Router({ mergeParams: true });

const KINDS = new Set(['blood_pressure', 'glucose', 'temperature', 'sleep_quality']);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { start, end } = parseDateRange(req.query);
    const kind = req.query.kind ?? null;

    if (kind !== null && !KINDS.has(kind)) {
      throw new HttpError(400, 'Unknown observation kind', 'invalid_kind');
    }

    let limit = DEFAULT_PAGE_LIMIT;
    if (req.query.limit !== undefined) {
      const raw = String(req.query.limit);
      const parsed = Number(raw);
      if (
        !/^\d+$/.test(raw) ||
        !Number.isSafeInteger(parsed) ||
        parsed < 1 ||
        parsed > MAX_PAGE_LIMIT
      ) {
        throw new HttpError(
          400,
          `limit must be between 1 and ${MAX_PAGE_LIMIT}`,
          'invalid_limit'
        );
      }
      limit = parsed;
    }

    let cursor = null;
    if (req.query.cursor !== undefined) {
      cursor = decodeCursor(String(req.query.cursor));
      if (!cursor) {
        throw new HttpError(400, 'Invalid pagination cursor', 'invalid_cursor');
      }
    }

    const page = await listObservationRowsPage(req.profile.id, {
      start,
      end,
      kind,
      limit,
      cursor,
    });

    res.json({
      observations: page.observations,
      pagination: {
        limit,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
      },
    });
  })
);

router.get(
  '/:observationId',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.observationId)) {
      throw new HttpError(404, 'Observation not found', 'observation_not_found');
    }

    const row = await getObservationRow(req.profile.id, req.params.observationId);

    if (!row) {
      throw new HttpError(404, 'Observation not found', 'observation_not_found');
    }

    res.json({ observation: observationFromRow(row) });
  })
);

router.post(
  '/',
  requireWriteAccess,
  asyncHandler(async (req, res) => {
    const payload = observationSchema.parse(req.body);
    const { observation, created } = await insertObservation(
      req.profile.id,
      req.account.id,
      payload
    );

    res.status(created ? 201 : 200).json({ observation });
  })
);

router.put(
  '/:observationId',
  requireWriteAccess,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.observationId)) {
      throw new HttpError(404, 'Observation not found', 'observation_not_found');
    }

    const payload = observationSchema.parse(req.body);
    let expectedVersion = null;
    if (req.query.expectedVersion !== undefined) {
      const raw = String(req.query.expectedVersion);
      const parsed = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < 1) {
        throw new HttpError(400, 'Invalid expectedVersion', 'invalid_version');
      }
      expectedVersion = parsed;
    }

    const existing = await getObservationRow(req.profile.id, req.params.observationId);

    if (!existing) {
      throw new HttpError(404, 'Observation not found', 'observation_not_found');
    }

    if (!canModifyObservation(req.membership, existing, req.account.id)) {
      throw new HttpError(403, 'You can only correct your own entries', 'observation_forbidden');
    }

    if (existing.kind !== payload.kind) {
      throw new HttpError(400, 'Observation kind cannot be changed', 'kind_immutable');
    }

    const { observation, conflict } = await updateObservationRow(
      req.profile.id,
      req.params.observationId,
      payload,
      expectedVersion
    );

    if (conflict) {
      throw new HttpError(
        409,
        'This reading changed on another device. Reload it before saving.',
        'observation_conflict'
      );
    }
    if (!observation) {
      throw new HttpError(404, 'Observation not found', 'observation_not_found');
    }

    res.json({ observation });
  })
);

router.delete(
  '/:observationId',
  requireWriteAccess,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.observationId)) {
      throw new HttpError(404, 'Observation not found', 'observation_not_found');
    }

    const existing = await getObservationRow(req.profile.id, req.params.observationId);

    if (!existing) {
      throw new HttpError(404, 'Observation not found', 'observation_not_found');
    }

    if (!canModifyObservation(req.membership, existing, req.account.id)) {
      throw new HttpError(403, 'You can only delete your own entries', 'observation_forbidden');
    }

    await deleteObservationRow(req.profile.id, req.params.observationId);
    res.status(204).end();
  })
);

module.exports = router;
