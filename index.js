// ===== 1. SETUP (imports, env, express, cors) =====
import 'dotenv/config';
import express from 'express';
import cors from 'cors';

const app = express();

const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:3000';

// CORS - must be before other middleware
app.use(cors({
  origin: CLIENT_URL,
  credentials: true
}));

// Body parser - Better Auth handler will be mounted before this in Phase 2
app.use(express.json({ limit: '5mb' }));

// ===== 2. DATABASE & HELPERS (mongo client, collections, indexes, utils) =====
import { MongoClient } from 'mongodb';

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || 'pathly';

if (!MONGODB_URI) {
  console.error('❌ MONGODB_URI is not set in .env');
  process.exit(1);
}

let db;
let client;

const jobsCol = 'jobs';
const applicationsCol = 'applications';
const savedJobsCol = 'savedJobs';
const paymentsCol = 'payments';
const usersCol = 'user'; // Better Auth collection

// Helpers
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const toObjectId = (id) => {
  try {
    return new MongoClient.ObjectId(id);
  } catch {
    return null;
  }
};

const startOfMonth = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
};

const endOfMonth = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
};

const paginate = (query, page = 1, limit = 10) => {
  const skip = (page - 1) * limit;
  return { skip, limit };
};

// PLANS constant (per §5 table)
const PLANS = {
  free: { name: 'Free', price: 0, recruiterLimit: 2, seekerLimit: 3 },
  basic: { name: 'Basic', price: 9, recruiterLimit: 5, seekerLimit: 6 },
  pro: { name: 'Pro', price: 19, recruiterLimit: 10, seekerLimit: 12 },
  ultra: { name: 'Ultra Pro', price: 39, recruiterLimit: 20, seekerLimit: 24 }
};

// ===== 3. BETTER AUTH (auth config, jwt plugin, handler mount) =====
// Will be implemented in Phase 2

// ===== 4. MIDDLEWARE (verifyJWT, verifyRole, error handler) =====
// Will be implemented in Phase 2

// ===== 5. PUBLIC ROUTES (jobs, filters, plans) =====
// Will be implemented in Phase 4

// ===== 6. RECRUITER ROUTES =====
// Will be implemented in Phase 5

// ===== 7. JOB SEEKER ROUTES =====
// Will be implemented in Phase 7

// ===== 8. ADMIN ROUTES =====
// Will be implemented in Phase 6

// ===== 9. PLANS & STRIPE =====
// Will be implemented in Phase 8

// ===== 10. SEED DATA =====
// Will be implemented in Phase 4

// ===== 11. START SERVER =====
async function startServer() {
  try {
    client = new MongoClient(MONGODB_URI);
    await client.connect();
    db = client.db(DB_NAME);
    
    // Create indexes
    await db.collection(jobsCol).createIndex({ status: 1, createdAt: -1 });
    await db.collection(jobsCol).createIndex({ recruiterId: 1 });
    await db.collection(jobsCol).createIndex({ title: 'text', 'company.name': 'text' });
    await db.collection(applicationsCol).createIndex({ seekerId: 1 });
    await db.collection(applicationsCol).createIndex({ recruiterId: 1 });
    await db.collection(applicationsCol).createIndex({ jobId: 1, seekerId: 1 }, { unique: true });
    await db.collection(savedJobsCol).createIndex({ seekerId: 1, jobId: 1 }, { unique: true });
    await db.collection(paymentsCol).createIndex({ createdAt: -1 });
    await db.collection(paymentsCol).createIndex({ stripeSessionId: 1 }, { unique: true });
    
    console.log('✅ MongoDB connected');
    console.log('✅ Indexes created');
  } catch (error) {
    console.error('❌ MongoDB connection failed:', error.message);
    process.exit(1);
  }

  // Health route
  app.get('/', (req, res) => {
    res.json('Pathly API running');
  });

  // 404 handler
  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Global error handler
  app.use((err, req, res, next) => {
    console.error('Error:', err);
    const status = err.status || 500;
    const message = err.message || 'Internal server error';
    res.status(status).json({ error: message, code: err.code });
  });

  app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
  });
}

startServer();