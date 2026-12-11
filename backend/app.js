const express = require('express');
const cors = require('cors');
const { ZodError } = require('zod');
const config = require('./config');
const { query } = require('./db');
const { HttpError } = require('./lib/errors');
const { asyncHandler } = require('./lib/asyncHandler');
const { authenticate } = require('./lib/auth');
const authRoutes = require('./routes/auth');
const profileRoutes = require('./routes/profiles');
const invitationRoutes = require('./routes/invitations');

const app = express();

app.disable('x-powered-by');
app.use(
  cors({
    origin: config.appOrigin,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '100kb' }));

app.get(
  '/api/health',
  asyncHandler(async (req, res) => {
    await query('SELECT 1');
    res.json({ status: 'ok' });
  })
);

app.use('/api/auth', authRoutes);
app.use('/api/invitations', authenticate, invitationRoutes);
app.use('/api/profiles', authenticate, profileRoutes);

app.use((req, res) => {
  res.status(404).json({ message: 'Not found' });
});

app.use((error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof ZodError) {
    res.status(400).json({
      message: 'Invalid request',
      code: 'validation_error',
      details: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
    return;
  }

  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({ message: 'Invalid JSON body', code: 'invalid_json' });
    return;
  }

  const status = error instanceof HttpError ? error.status : 500;
  if (status >= 500) {
    // Never log request bodies; they can contain health data.
    console.error('Unhandled API error:', error.message);
  }

  res.status(status).json({
    message: status >= 500 ? 'Internal server error' : error.message,
    ...(error.code ? { code: error.code } : {}),
  });
});

module.exports = app;
