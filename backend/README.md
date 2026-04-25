# Mock Backend for Elder Care Health Tracker

This is a mock backend server for the Elder Care Health Tracker frontend application. It provides all the API endpoints needed to run the healthcare app in a development environment.

## Features

- Authentication endpoints (register, login, logout)
- Health data endpoints (vitals CRUD operations)
- Reports endpoint
- In-memory data storage
- Pre-populated with test data

## Prerequisites

- Node.js (v14 or higher)
- npm or yarn

## Installation

1. Navigate to the backend directory:
   ```bash
   cd backend
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

## Running the Server

Start the mock server:
```bash
npm start
```

Or for development with auto-restart:
```bash
npm run dev
```

The server will start on `http://localhost:5000`

## API Endpoints

- `POST /api/auth/register` - Register a new user
- `POST /api/auth/login` - Login with email and password
- `POST /api/auth/logout` - Logout
- `GET /api/vitals/:userId` - Get user vitals (with optional startDate and endDate query params)
- `POST /api/vitals` - Add a new vital record
- `PUT /api/vitals/:id` - Update an existing vital record
- `DELETE /api/vitals/:id` - Delete a vital record
- `GET /api/reports/:userId` - Get health reports (with startDate and endDate query params)
- `GET /api/health` - Health check endpoint

## Test Credentials

The server comes pre-populated with test users:

**Test User 1:**
- Email: `test@example.com`
- Password: `password`

**Test User 2:**
- Email: `jane@example.com`
- Password: `password`

## Health Data

The mock server is pre-populated with sample health data for the test users to demonstrate the app's functionality.

## Notes

- This is a mock server for development and testing purposes only
- Data is stored in-memory and will be reset when the server restarts
- Do not use this for production or with real health data
- JWT tokens are signed with a mock secret that changes on server restart