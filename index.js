// ===== 1. SETUP (imports, env, express, cors) =====
import 'dotenv/config';
import express from 'express';
import cors from 'cors';

const app = express();

const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:3000';
const BETTER_AUTH_URL = process.env.BETTER_AUTH_URL || 'http://localhost:5000';
const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET;

// CORS - must be before other middleware
app.use(cors({
  origin: CLIENT_URL,
  credentials: true
}));

// ===== 2. DATABASE & HELPERS (mongo client, collections, indexes, utils) =====
import { MongoClient, ObjectId } from 'mongodb';

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || 'pathly';

if (!MONGODB_URI) {
  console.error('❌ MONGODB_URI is not set in .env');
  process.exit(1);
}

// Connect to MongoDB at module level for Better Auth
const mongoClient = new MongoClient(MONGODB_URI);
await mongoClient.connect();
const db = mongoClient.db(DB_NAME);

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
    return new ObjectId(id);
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

// Plan helpers
const getEffectivePlan = (user) => {
  if (!user) return 'free';
  if (user.status === 'blocked') return 'free';
  if (user.plan && user.plan !== 'free' && user.planExpiresAt && new Date(user.planExpiresAt) > new Date()) {
    return user.plan;
  }
  return 'free';
};

const getLimit = (role, plan) => {
  const effectivePlan = PLANS[plan] || PLANS.free;
  return role === 'recruiter' ? effectivePlan.recruiterLimit : effectivePlan.seekerLimit;
};

// ===== 3. BETTER AUTH (auth config, jwt plugin, handler mount) =====
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { jwt } from 'better-auth/plugins';

export const auth = betterAuth({
  database: mongodbAdapter(db),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8
  },
  secret: BETTER_AUTH_SECRET,
  baseURL: BETTER_AUTH_URL,
  trustedOrigins: [CLIENT_URL],
  plugins: [
    jwt()
  ],
  user: {
    additionalFields: {
      role: {
        type: 'string',
        defaultValue: 'seeker',
        required: false,
        input: false
      },
      companyName: {
        type: 'string',
        required: false
      },
      plan: {
        type: 'string',
        defaultValue: 'free',
        required: false,
        input: false
      },
      planExpiresAt: {
        type: 'date',
        required: false,
        input: false
      },
      status: {
        type: 'string',
        defaultValue: 'active',
        required: false,
        input: false
      },
      phone: {
        type: 'string',
        required: false
      },
      headline: {
        type: 'string',
        required: false
      },
      location: {
        type: 'string',
        required: false
      },
      skills: {
        type: 'string[]',
        required: false
      },
      resumeImage: {
        type: 'string',
        required: false
      }
    }
  },
  databaseHooks: {
    user: {
      create: {
        before: async (ctx) => {
          const data = ctx.data || ctx.body || ctx.input || ctx || {};
          const role = data.role || 'seeker';
          
          if (role === 'admin') {
            throw new Error('Admin role cannot be created via sign-up');
          }
          
          if (role === 'recruiter' && !data.companyName) {
            throw new Error('Company name is required for recruiters');
          }
          
          if (role !== 'seeker' && role !== 'recruiter') {
            throw new Error('Invalid role. Must be seeker or recruiter');
          }
        }
      }
    }
  }
});

// Mount Better Auth handler BEFORE express.json()
app.use('/api/auth', (req, res, next) => {
  console.log('[AUTH MOUNT] Request:', req.method, req.url, req.originalUrl);
  next();
});

app.use('/api/auth', async (req, res) => {
  try {
    const protocol = req.protocol || 'http';
    const host = req.get('host') || req.headers.host || `${req.hostname}:${PORT}`;
    const url = `${protocol}://${host}${req.originalUrl}`;
    
    // Validate URL before creating Request
    try {
      new URL(url);
    } catch (e) {
      console.log('[AUTH HANDLER] Invalid URL:', url, 'protocol:', protocol, 'host:', host, 'originalUrl:', req.originalUrl);
      return res.status(500).json({ error: 'Invalid request URL', code: 'INVALID_URL' });
    }
    
    console.log('[AUTH HANDLER] Calling auth.handler with URL:', url);
    
    const headers = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) {
        headers[key] = value.join(', ');
      } else if (value !== undefined) {
        headers[key] = value;
      }
    }
    
    let body = undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['content-type']?.includes('application/json')) {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks).toString();
      if (rawBody) {
        body = rawBody;
      }
    }
    
    const fetchRequest = new Request(url, {
      method: req.method,
      headers: headers,
      body: body,
      credentials: 'include'
    });
    
    const response = await auth.handler(fetchRequest);
    console.log('[AUTH HANDLER] Response status:', response.status);
    
    for (const [key, value] of response.headers.entries()) {
      res.setHeader(key, value);
    }
    
    res.status(response.status);
    
    const responseBody = await response.arrayBuffer();
    if (responseBody.byteLength > 0) {
      res.send(Buffer.from(responseBody));
    } else {
      res.end();
    }
  } catch (error) {
    console.log('Better Auth handler error:', error.message, error.stack);
    res.status(500).json({ error: 'Authentication service error' });
  }
});

// Body parser - AFTER Better Auth handler
app.use(express.json({ limit: '5mb' }));

// ===== 4. MIDDLEWARE (verifyJWT, verifyRole, error handler) =====
import { createRemoteJWKSet, jwtVerify } from 'jose';

const JWKS = createRemoteJWKSet(new URL(`${BETTER_AUTH_URL}/api/auth/jwks`));

const verifyJWT = asyncHandler(async (req, res, next) => {
  // Try to get token from Authorization header (Bearer token)
  let token = null;
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  }
  
  // Also check for session token in cookie
  if (!token && req.headers.cookie) {
    const cookies = req.headers.cookie.split(';').reduce((acc, cookie) => {
      const [key, value] = cookie.trim().split('=');
      acc[key] = value;
      return acc;
    }, {});
    token = cookies['better-auth.session_token'];
  }
  
  if (!token) {
    return res.status(401).json({ error: 'Missing or invalid token', code: 'UNAUTHORIZED' });
  }
  
  // First try JWT verification
  let userId = null;
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: BETTER_AUTH_URL,
      audience: BETTER_AUTH_URL
    });
    userId = payload.sub;
  } catch (jwtError) {
    // JWT verification failed, try session token verification
  }
  
  // If JWT didn't work, try session token
  if (!userId) {
    // Session token format: token.signature
    const sessionToken = token.split('.')[0];
    if (sessionToken) {
      const session = await db.collection('session').findOne({ token: sessionToken });
      if (session && session.expiresAt > new Date()) {
        userId = session.userId.toString();
      }
    }
  }
  
  if (!userId) {
    return res.status(401).json({ error: 'Invalid or expired token', code: 'UNAUTHORIZED' });
  }
  
  const objectId = toObjectId(userId);
  if (!objectId) {
    return res.status(401).json({ error: 'Invalid user ID', code: 'UNAUTHORIZED' });
  }
  
  const user = await db.collection(usersCol).findOne({ _id: objectId });
  if (!user) {
    return res.status(401).json({ error: 'User not found', code: 'UNAUTHORIZED' });
  }
  
  if (user.status === 'blocked') {
    return res.status(403).json({ error: 'Account blocked', code: 'BLOCKED' });
  }
  
  req.user = user;
  next();
});

const verifyRole = (...roles) => asyncHandler(async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
  }
  
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Insufficient permissions', code: 'FORBIDDEN' });
  }
  
  next();
});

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

  // Health route
  app.get('/', (req, res) => {
    res.json('Pathly API running');
  });

  // GET /me - Current user with effective plan
  app.get('/me', verifyJWT, asyncHandler(async (req, res) => {
    const user = req.user;
    const effectivePlan = getEffectivePlan(user);
    const limit = getLimit(user.role, effectivePlan);
    
    const monthStart = startOfMonth();
    const monthEnd = endOfMonth();
    
    let used = 0;
    if (user.role === 'recruiter') {
      used = await db.collection(jobsCol).countDocuments({
        recruiterId: user._id,
        createdAt: { $gte: monthStart, $lte: monthEnd }
      });
    } else if (user.role === 'seeker') {
      used = await db.collection(applicationsCol).countDocuments({
        seekerId: user._id,
        createdAt: { $gte: monthStart, $lte: monthEnd }
      });
    }
    
    res.json({
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      plan: effectivePlan,
      planExpiresAt: user.planExpiresAt,
      status: user.status,
      companyName: user.companyName,
      phone: user.phone,
      headline: user.headline,
      location: user.location,
      skills: user.skills || [],
      usage: { used, limit, plan: effectivePlan, resetsAt: monthEnd }
    });
  }));

  // 404 handler
  app.use((req, res) => {
    console.log('[404 HANDLER] Hit for:', req.method, req.url, req.originalUrl);
    res.status(404).json({ error: 'Not found' });
  });

  // Global error handler
  app.use((err, req, res, next) => {
    console.error('Error:', err);
    const status = err.status || 500;
    const message = err.message || 'Internal server error';
    res.status(status).json({ error: message, code: err.code });
  });

  const server = app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
  });
}

startServer();