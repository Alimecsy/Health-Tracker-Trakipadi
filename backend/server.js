const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');

const app = express();
const PORT = 5001;

// Middleware
app.use(cors());
app.use(express.json());

// In-memory data storage (for mock purposes only)
// Passwords are all 'password' hashed with bcrypt
let users = [
  {
    id: '1',
    name: 'Test User',
    email: 'test@example.com',
    password: '$2a$10$.U82.auLQnpo5mGDMhVk9eRV2X3h5sZKugwHgU/TzWRU782i8AAbW', // 'password' hashed with bcrypt
    createdAt: new Date().toISOString()
  },
  {
    id: '2',
    name: 'Jane Smith',
    email: 'jane@example.com',
    password: '$2a$10$.U82.auLQnpo5mGDMhVk9eRV2X3h5sZKugwHgU/TzWRU782i8AAbW', // 'password' hashed
    createdAt: new Date().toISOString()
  }
];

let vitals = [
  {
    id: '1',
    userId: '1',
    date: '2023-11-20T10:00:00Z',
    bpSystolic: 120,
    bpDiastolic: 80,
    glucose: 95,
    sleepHours: 7.5,
    appetite: 'good',
    mealType: 'breakfast',
    notes: 'Feeling well today'
  },
  {
    id: '2',
    userId: '1',
    date: '2023-11-21T10:00:00Z',
    bpSystolic: 125,
    bpDiastolic: 82,
    glucose: 102,
    sleepHours: 6.5,
    appetite: 'fair',
    mealType: 'lunch',
    notes: 'Slight headache in the afternoon'
  }
];

// JWT Secret (for mock purposes only)
const JWT_SECRET = 'mock_healthcare_app_secret';

// Utility function to generate ID
const generateId = () => Date.now().toString();

// Authentication Routes
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;

    // Check if user already exists
    const existingUser = users.find(user => user.email === email);
    if (existingUser) {
      return res.status(400).json({ message: 'User already exists with this email' });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Create new user
    const newUser = {
      id: generateId(),
      name,
      email,
      password: hashedPassword,
      createdAt: new Date().toISOString()
    };

    users.push(newUser);

    // Generate token
    const token = jwt.sign(
      { userId: newUser.id, email: newUser.email },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.status(201).json({
      token,
      user: {
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        createdAt: newUser.createdAt
      }
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ message: 'Server error during registration' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    // Find user
    const user = users.find(user => user.email === email);
    if (!user) {
      return res.status(400).json({ message: 'Invalid email or password' });
    }

    // Check password
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(400).json({ message: 'Invalid email or password' });
    }

    // Generate token
    const token = jwt.sign(
      { userId: user.id, email: user.email },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Server error during login' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  // For mock backend, we just confirm the logout
  res.json({ success: true });
});

// Health Data Routes
app.get('/api/vitals/:userId', (req, res) => {
  try {
    const { userId } = req.params;
    const { startDate, endDate } = req.query;

    // Verify user exists
    const user = users.find(u => u.id === userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Filter vitals by user and date range if provided
    let userVitals = vitals.filter(vital => vital.userId === userId);

    if (startDate) {
      const start = new Date(startDate);
      userVitals = userVitals.filter(vital => new Date(vital.date) >= start);
    }

    if (endDate) {
      const end = new Date(endDate);
      userVitals = userVitals.filter(vital => new Date(vital.date) <= end);
    }

    res.json(userVitals);
  } catch (error) {
    console.error('Get vitals error:', error);
    res.status(500).json({ message: 'Server error fetching vitals' });
  }
});

app.post('/api/vitals', (req, res) => {
  try {
    const vitalData = req.body;

    // In a real app, we would verify the user with the JWT token
    // For mock purposes, we'll just create the vital record
    
    const newVital = {
      id: generateId(),
      ...vitalData,
      date: vitalData.date || new Date().toISOString()
    };

    vitals.push(newVital);

    res.status(201).json(newVital);
  } catch (error) {
    console.error('Add vital error:', error);
    res.status(500).json({ message: 'Server error adding vital' });
  }
});

app.put('/api/vitals/:id', (req, res) => {
  try {
    const { id } = req.params;
    const vitalData = req.body;

    const vitalIndex = vitals.findIndex(vital => vital.id === id);
    if (vitalIndex === -1) {
      return res.status(404).json({ message: 'Vital record not found' });
    }

    // Update the vital record
    vitals[vitalIndex] = { ...vitals[vitalIndex], ...vitalData };

    res.json(vitals[vitalIndex]);
  } catch (error) {
    console.error('Update vital error:', error);
    res.status(500).json({ message: 'Server error updating vital' });
  }
});

app.delete('/api/vitals/:id', (req, res) => {
  try {
    const { id } = req.params;

    const vitalIndex = vitals.findIndex(vital => vital.id === id);
    if (vitalIndex === -1) {
      return res.status(404).json({ message: 'Vital record not found' });
    }

    vitals.splice(vitalIndex, 1);

    res.json({ message: 'Vital record deleted successfully' });
  } catch (error) {
    console.error('Delete vital error:', error);
    res.status(500).json({ message: 'Server error deleting vital' });
  }
});

// Reports endpoint
app.get('/api/reports/:userId', (req, res) => {
  try {
    const { userId } = req.params;
    const { startDate, endDate } = req.query;

    // Verify user exists
    const user = users.find(u => u.id === userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Filter vitals by user and date range
    let userVitals = vitals.filter(vital => vital.userId === userId);

    if (startDate) {
      const start = new Date(startDate);
      userVitals = userVitals.filter(vital => new Date(vital.date) >= start);
    }

    if (endDate) {
      const end = new Date(endDate);
      userVitals = userVitals.filter(vital => new Date(vital.date) <= end);
    }

    // Generate some aggregated data for the report
    let bpSystolicSum = 0, bpDiastolicSum = 0, glucoseSum = 0;
    let bpSystolicCount = 0, bpDiastolicCount = 0, glucoseCount = 0;
    const sleepHours = [];

    userVitals.forEach(vital => {
      if (vital.bpSystolic !== undefined) {
        bpSystolicSum += vital.bpSystolic;
        bpSystolicCount++;
      }
      if (vital.bpDiastolic !== undefined) {
        bpDiastolicSum += vital.bpDiastolic;
        bpDiastolicCount++;
      }
      if (vital.glucose !== undefined) {
        glucoseSum += vital.glucose;
        glucoseCount++;
      }
      if (vital.sleepHours !== undefined) {
        sleepHours.push(vital.sleepHours);
      }
    });

    const report = {
      userId: user.id,
      userName: user.name,
      dateRange: { startDate, endDate },
      summary: {
        totalEntries: userVitals.length,
        averageBpSystolic: bpSystolicCount > 0 ? Math.round(bpSystolicSum / bpSystolicCount) : null,
        averageBpDiastolic: bpDiastolicCount > 0 ? Math.round(bpDiastolicSum / bpDiastolicCount) : null,
        averageGlucose: glucoseCount > 0 ? Math.round(glucoseSum / glucoseCount) : null,
        averageSleepHours: sleepHours.length > 0 ? 
          Math.round((sleepHours.reduce((sum, h) => sum + h, 0) / sleepHours.length) * 10) / 10 : null
      },
      vitals: userVitals
    };

    res.json(report);
  } catch (error) {
    console.error('Get report error:', error);
    res.status(500).json({ message: 'Server error fetching report' });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`Mock Healthcare API server running on http://localhost:${PORT}`);
  console.log(`Test credentials:`);
  console.log(`Email: test@example.com`);
  console.log(`Password: password`);
});