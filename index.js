// ===== 1. SETUP (imports, env, express, cors) =====
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import Stripe from 'stripe';

const app = express();

const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || 'https://pathly-client.vercel.app';
const BETTER_AUTH_URL = process.env.BETTER_AUTH_URL || 'http://localhost:5000';
const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET;
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;

// Initialize Stripe (will be null in mock mode)
const stripe = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY, { apiVersion: '2025-08-27.basil' }) : null;
if (!stripe) {
  console.warn('⚠️  STRIPE_SECRET_KEY not set — running in MOCK payment mode');
}

const ALLOWED_ORIGINS = [
  'https://pathly-client.vercel.app',
  'http://localhost:3000',
  process.env.CLIENT_URL
].filter(Boolean);

// CORS - must be before other middleware
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Cookie'],
}));

// Health check (top-level)
app.get('/', (req, res) => res.status(200).json({ status: 'ok', service: 'pathly-server' }));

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
  advanced: {
    defaultCookieAttributes: {
      sameSite: "none",
      secure: true,
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8
  },
  secret: BETTER_AUTH_SECRET,
  baseURL: BETTER_AUTH_URL,
  trustedOrigins: ALLOWED_ORIGINS,
  plugins: [
    jwt()
  ],
  user: {
    additionalFields: {
      role: {
        type: 'string',
        defaultValue: 'seeker',
        required: false,
        input: true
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
        before: async (user, context) => {
          // Get raw sign-up input from context.body (before parseUserInput processes it)
          const rawBody = context?.body || {};
          const role = rawBody.role || 'seeker';
          
          if (role === 'admin') {
            throw new Error('Admin role cannot be created via sign-up');
          }
          
          if (role === 'recruiter' && !rawBody.companyName) {
            throw new Error('Company name is required for recruiters');
          }
          
          if (role !== 'seeker' && role !== 'recruiter') {
            throw new Error('Invalid role. Must be seeker or recruiter');
          }
          
          // Return the role to be set on the user object
          return { role };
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
  console.log('[VERIFY JWT] Checking:', req.method, req.url);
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
    const { payload } = await jwtVerify(token, JWKS);
    userId = payload.sub;
  } catch (jwtError) {
    // JWT verification failed, try Better Auth session
    try {
      const baSession = await auth.api.getSession({ headers: req.headers });
      if (baSession?.user?.id) {
        userId = baSession.user.id;
      }
    } catch (e) {}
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

  const userRole = req.user.role?.toLowerCase();
  const allowedRoles = roles.map(r => r.toLowerCase());
  if (!allowedRoles.includes(userRole)) {
    return res.status(403).json({ error: 'Insufficient permissions', code: 'FORBIDDEN' });
  }

  next();
});

// ===== 5. PUBLIC ROUTES (jobs, filters, plans) =====
// GET /jobs - List approved jobs with search, filters, pagination
app.get('/jobs', asyncHandler(async (req, res) => {
  const { search, remote, type, category, company, sort = 'recent', page = 1, limit = 10 } = req.query;
  
  const query = { status: 'approved' };
  
  if (search) {
    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { title: { $regex: escapedSearch, $options: 'i' } },
      { 'company.name': { $regex: escapedSearch, $options: 'i' } },
      { skills: { $regex: escapedSearch, $options: 'i' } }
    ];
  }
  
  if (remote === 'true') query.isRemote = true;
  if (type) {
    const types = Array.isArray(type) ? type : [type];
    const normalizedTypes = types.map(t => t.trim()).filter(Boolean);
    if (normalizedTypes.length > 0) {
      query.type = { $in: normalizedTypes };
    }
  }
  if (category) query.category = category;
  if (company) query['company.name'] = company;
  
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(50, Math.max(1, parseInt(limit)));
  const { skip } = paginate(query, pageNum, limitNum);
  
  let sortObj = { createdAt: -1 };
  if (sort === 'salary') sortObj = { salaryMax: -1 };
  
  const [items, total] = await Promise.all([
    db.collection(jobsCol).find(query).sort(sortObj).skip(skip).limit(limitNum).toArray(),
    db.collection(jobsCol).countDocuments(query)
  ]);
  
  res.json({
    items: items.map(job => ({
      ...job,
      id: job._id.toString(),
      recruiterId: job.recruiterId.toString()
    })),
    total,
    page: pageNum,
    pages: Math.ceil(total / limitNum)
  });
}));

// GET /jobs/filters - Get filter options with counts
app.get('/jobs/filters', asyncHandler(async (req, res) => {
  const baseQuery = { status: 'approved' };
  
  const [categories, companies, types] = await Promise.all([
    db.collection(jobsCol).aggregate([
      { $match: baseQuery },
      { $group: { _id: '$category', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]).toArray(),
    db.collection(jobsCol).aggregate([
      { $match: baseQuery },
      { $group: { _id: '$company.name', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 20 }
    ]).toArray(),
    db.collection(jobsCol).aggregate([
      { $match: baseQuery },
      { $group: { _id: '$type', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]).toArray()
  ]);
  
  res.json({
    categories: categories.map(c => ({ value: c._id, count: c.count })),
    companies: companies.map(c => ({ value: c._id, count: c.count })),
    types: types.map(t => ({ value: t._id, count: t.count }))
  });
}));

// GET /jobs/:id - Get job details (approved or closed)
app.get('/jobs/:id', asyncHandler(async (req, res) => {
  const objectId = toObjectId(req.params.id);
  if (!objectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });
  
  const job = await db.collection(jobsCol).findOne({ 
    _id: objectId, 
    status: { $in: ['approved', 'closed'] } 
  });
  
  if (!job) return res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });
  
  // Get similar jobs (same category, max 3, excluding current)
  const similar = await db.collection(jobsCol).find({
    _id: { $ne: objectId },
    category: job.category,
    status: 'approved'
  }).limit(3).toArray();
  
  res.json({
    ...job,
    id: job._id.toString(),
    recruiterId: job.recruiterId.toString(),
    similar: similar.map(s => ({
      ...s,
      id: s._id.toString(),
      recruiterId: s.recruiterId.toString()
    }))
  });
}));

// GET /plans - Get available plans
app.get('/plans', (req, res) => {
  res.json({
    plans: [
      { id: 'basic', name: 'Basic', price: PLANS.basic.price, limits: { recruiter: PLANS.basic.recruiterLimit, seeker: PLANS.basic.seekerLimit }, features: ['Post up to 5 jobs/month', 'Apply to up to 6 jobs/month', 'Basic support'] },
      { id: 'pro', name: 'Pro', price: PLANS.pro.price, limits: { recruiter: PLANS.pro.recruiterLimit, seeker: PLANS.pro.seekerLimit }, features: ['Post up to 10 jobs/month', 'Apply to up to 12 jobs/month', 'Priority support', 'Advanced analytics'], popular: true },
      { id: 'ultra', name: 'Ultra Pro', price: PLANS.ultra.price, limits: { recruiter: PLANS.ultra.recruiterLimit, seeker: PLANS.ultra.seekerLimit }, features: ['Post up to 20 jobs/month', 'Apply to up to 24 jobs/month', '24/7 support', 'Advanced analytics', 'Custom branding'] }
    ]
  });
});

// ===== 6. RECRUITER ROUTES =====
// POST /recruiter/jobs - Create a new job (pending)
app.post('/recruiter/jobs', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const {
    title, category, type, location, isRemote, salaryMin, salaryMax, currency,
    experience, description, responsibilities, skills, benefits, deadline, company
  } = req.body;

  // Validate required fields (location optional for remote jobs)
  const locationRequired = !isRemote;
  if (!title || !category || !type || (locationRequired && !location) || !experience || !description) {
    return res.status(400).json({ error: 'Missing required fields', code: 'MISSING_FIELDS' });
  }

  // Validate enums
  const validCategories = ['Design', 'Engineering', 'Product', 'Data', 'Marketing', 'Support'];
  const validTypes = ['Full-time', 'Part-time', 'Contract', 'Internship'];
  if (!validCategories.includes(category)) {
    return res.status(400).json({ error: 'Invalid category', code: 'INVALID_CATEGORY' });
  }
  if (!validTypes.includes(type)) {
    return res.status(400).json({ error: 'Invalid job type', code: 'INVALID_TYPE' });
  }

  // Validate salary
  const min = parseInt(salaryMin);
  const max = parseInt(salaryMax);
  if (isNaN(min) || isNaN(max) || min > max) {
    return res.status(400).json({ error: 'Invalid salary range', code: 'INVALID_SALARY' });
  }

  // Validate deadline
  const deadlineDate = new Date(deadline);
  if (isNaN(deadlineDate.getTime()) || deadlineDate <= new Date()) {
    return res.status(400).json({ error: 'Invalid deadline', code: 'INVALID_DEADLINE' });
  }

  // Check monthly limit
  const effectivePlan = getEffectivePlan(req.user);
  const limit = getLimit('recruiter', effectivePlan);
  const monthStart = startOfMonth();
  const monthEnd = endOfMonth();
  
  const used = await db.collection(jobsCol).countDocuments({
    recruiterId: req.user._id,
    createdAt: { $gte: monthStart, $lte: monthEnd }
  });

  if (used >= limit) {
    return res.status(403).json({
      error: 'Monthly job posting limit reached',
      code: 'LIMIT_REACHED',
      data: { used, limit, plan: effectivePlan }
    });
  }

  // Build job object
  const newJob = {
    title: title.trim(),
    company: company || { name: req.user.companyName, industry: '', website: '', about: '', size: '' },
    category,
    type,
    location: location.trim(),
    isRemote: Boolean(isRemote),
    salaryMin: min,
    salaryMax: max,
    currency: currency || 'USD',
    experience: experience.trim(),
    description: description.trim(),
    responsibilities: Array.isArray(responsibilities) ? responsibilities.filter(r => r.trim()) : [],
    skills: Array.isArray(skills) ? skills.filter(s => s.trim()) : [],
    benefits: Array.isArray(benefits) ? benefits : [],
    deadline: deadlineDate,
    status: 'pending',
    recruiterId: req.user._id,
    createdAt: new Date(),
    updatedAt: new Date()
  };

  const result = await db.collection(jobsCol).insertOne(newJob);
  const job = await db.collection(jobsCol).findOne({ _id: result.insertedId });

  res.status(201).json({
    ...job,
    id: job._id.toString(),
    recruiterId: job.recruiterId.toString()
  });
}));

// GET /recruiter/jobs - List own jobs with applicant counts
app.get('/recruiter/jobs', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const { status, page = 1, limit = 10 } = req.query;
  
  const query = { recruiterId: req.user._id };
  if (status) query.status = status;
  
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(50, Math.max(1, parseInt(limit)));
  const { skip } = paginate(query, pageNum, limitNum);
  
  const [items, total] = await Promise.all([
    db.collection(jobsCol).find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum).toArray(),
    db.collection(jobsCol).countDocuments(query)
  ]);
  
  // Get applicant counts for each job
  const jobIds = items.map(j => j._id);
  const applicantCounts = await db.collection(applicationsCol).aggregate([
    { $match: { jobId: { $in: jobIds } } },
    { $group: { _id: '$jobId', count: { $sum: 1 } } }
  ]).toArray();
  
  const countMap = new Map(applicantCounts.map(a => [a._id.toString(), a.count]));
  
  res.json({
    items: items.map(job => ({
      ...job,
      id: job._id.toString(),
      recruiterId: job.recruiterId.toString(),
      applicantsCount: countMap.get(job._id.toString()) || 0
    })),
    total,
    page: pageNum,
    pages: Math.ceil(total / limitNum)
  });
}));

// PATCH /recruiter/jobs/:id - Close or Reopen job
app.patch('/recruiter/jobs/:id', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const objectId = toObjectId(req.params.id);
  if (!objectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });
  
  const { action } = req.body;
  if (!['close', 'reopen'].includes(action)) {
    return res.status(400).json({ error: 'Invalid action. Must be "close" or "reopen"', code: 'INVALID_ACTION' });
  }
  
  const job = await db.collection(jobsCol).findOne({ _id: objectId, recruiterId: req.user._id });
  if (!job) return res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });
  
  if (action === 'close') {
    if (job.status !== 'approved') {
      return res.status(409).json({ error: 'Only approved jobs can be closed', code: 'INVALID_STATUS_TRANSITION' });
    }
    await db.collection(jobsCol).updateOne(
      { _id: objectId },
      { $set: { status: 'closed', updatedAt: new Date() } }
    );
  } else if (action === 'reopen') {
    if (job.status !== 'closed') {
      return res.status(409).json({ error: 'Only closed jobs can be reopened', code: 'INVALID_STATUS_TRANSITION' });
    }
    await db.collection(jobsCol).updateOne(
      { _id: objectId },
      { $set: { status: 'approved', updatedAt: new Date() } }
    );
  }
  
  const updatedJob = await db.collection(jobsCol).findOne({ _id: objectId });
  res.json({
    ...updatedJob,
    id: updatedJob._id.toString(),
    recruiterId: updatedJob.recruiterId.toString()
  });
}));

// DELETE /recruiter/jobs/:id - Delete own job
app.delete('/recruiter/jobs/:id', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const objectId = toObjectId(req.params.id);
  if (!objectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });

  const result = await db.collection(jobsCol).deleteOne({ _id: objectId, recruiterId: req.user._id });
  if (result.deletedCount === 0) return res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });

  // Also delete related applications
  await db.collection(applicationsCol).deleteMany({ jobId: objectId });
  // Also delete related saved jobs
  await db.collection(savedJobsCol).deleteMany({ jobId: objectId });

  res.json({ success: true, message: 'Job deleted successfully' });
}));

// GET /recruiter/stats - Dashboard stats
app.get('/recruiter/stats', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const userId = req.user._id;
  
  const [totalPosts, totalApplicants, activeJobs, closedJobs] = await Promise.all([
    db.collection(jobsCol).countDocuments({ recruiterId: userId }),
    db.collection(applicationsCol).countDocuments({ recruiterId: userId }),
    db.collection(jobsCol).countDocuments({ recruiterId: userId, status: 'approved' }),
    db.collection(jobsCol).countDocuments({ recruiterId: userId, status: 'closed' })
  ]);
  
  // Recent applications (last 5)
  const recentApplications = await db.collection(applicationsCol).aggregate([
    { $match: { recruiterId: userId } },
    { $sort: { createdAt: -1 } },
    { $limit: 5 },
    { $lookup: { from: 'jobs', localField: 'jobId', foreignField: '_id', as: 'job' } },
    { $unwind: '$job' },
    { $project: {
      _id: 1,
      jobId: 1,
      seekerName: '$fullName',
      seekerEmail: '$email',
      jobTitle: '$job.title',
      status: 1,
      createdAt: 1
    }}
  ]).toArray();
  
  res.json({
    totalPosts,
    totalApplicants,
    activeJobs,
    closedJobs,
    recentApplications: recentApplications.map(a => ({
      ...a,
      id: a._id.toString(),
      jobId: a.jobId.toString()
    }))
  });
}));

// GET /recruiter/usage - Current month usage
app.get('/recruiter/usage', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const effectivePlan = getEffectivePlan(req.user);
  const limit = getLimit('recruiter', effectivePlan);
  const monthStart = startOfMonth();
  const monthEnd = endOfMonth();
  
  const used = await db.collection(jobsCol).countDocuments({
    recruiterId: req.user._id,
    createdAt: { $gte: monthStart, $lte: monthEnd }
  });
  
  res.json({ used, limit, plan: effectivePlan, resetsAt: monthEnd });
}));

// ===== 6b. RECRUITER APPLICANTS ROUTES =====
// GET /recruiter/applicants - List applicants for recruiter's jobs
app.get('/recruiter/applicants', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const { jobId, status, page = 1, limit = 20 } = req.query;

  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));

  // First get recruiter's job IDs
  const recruiterJobs = await db.collection(jobsCol).find({ recruiterId: req.user._id }).project({ _id: 1 }).toArray();
  const jobIds = recruiterJobs.map(j => j._id);

  if (jobIds.length === 0) {
    return res.json({ items: [], total: 0, page: pageNum, pages: 0 });
  }

  const query = { jobId: { $in: jobIds } };
  if (jobId) {
    if (!ObjectId.isValid(jobId)) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });
    query.jobId = new ObjectId(jobId);
  }
  if (status) query.status = status;

  const { skip } = paginate(query, pageNum, limitNum);

  const [items, total] = await Promise.all([
    db.collection(applicationsCol).find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum).toArray(),
    db.collection(applicationsCol).countDocuments(query)
  ]);

  // Get job info for each application
  const applicationJobIds = [...new Set(items.map(a => a.jobId.toString()))];
  const jobs = await db.collection(jobsCol).find({ _id: { $in: applicationJobIds.map(id => toObjectId(id)) } }).project({ title: 1, company: 1 }).toArray();
  const jobMap = new Map(jobs.map(j => [j._id.toString(), { title: j.title, company: j.company }]));

  // Get seeker info for each application
  const seekerIds = [...new Set(items.map(a => a.seekerId.toString()))];
  const seekers = await db.collection(usersCol).find({ _id: { $in: seekerIds.map(id => toObjectId(id)) } }).project({ name: 1, email: 1, headline: 1, location: 1 }).toArray();
  const seekerMap = new Map(seekers.map(s => [s._id.toString(), { name: s.name, email: s.email, headline: s.headline, location: s.location }]));

  res.json({
    items: items.map(app => ({
      ...app,
      id: app._id.toString(),
      jobId: app.jobId.toString(),
      seekerId: app.seekerId.toString(),
      recruiterId: app.recruiterId.toString(),
      job: jobMap.get(app.jobId.toString()),
      seeker: seekerMap.get(app.seekerId.toString())
    })),
    total,
    page: pageNum,
    pages: Math.ceil(total / limitNum)
  });
}));

// GET /recruiter/applicants/:id - Full applicant details
app.get('/recruiter/applicants/:id', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const objectId = toObjectId(req.params.id);
  if (!objectId) return res.status(400).json({ error: 'Invalid applicant ID', code: 'INVALID_ID' });

  const application = await db.collection(applicationsCol).findOne({ _id: objectId });
  if (!application) return res.status(404).json({ error: 'Application not found', code: 'NOT_FOUND' });

  // Verify this application is for one of the recruiter's jobs
  const job = await db.collection(jobsCol).findOne({ _id: application.jobId, recruiterId: req.user._id });
  if (!job) return res.status(403).json({ error: 'Not authorized to view this application', code: 'FORBIDDEN' });

  // Get seeker details
  const seeker = await db.collection(usersCol).findOne({ _id: application.seekerId });
  if (!seeker) return res.status(404).json({ error: 'Seeker not found', code: 'NOT_FOUND' });

  res.json({
    ...application,
    id: application._id.toString(),
    jobId: application.jobId.toString(),
    seekerId: application.seekerId.toString(),
    recruiterId: application.recruiterId.toString(),
    seeker: {
      id: seeker._id.toString(),
      name: seeker.name,
      email: seeker.email,
      phone: seeker.phone,
      headline: seeker.headline,
      location: seeker.location,
      skills: seeker.skills || [],
      resumeImage: seeker.resumeImage
    },
    job: {
      id: job._id.toString(),
      title: job.title,
      company: job.company
    }
  });
}));

// PATCH /recruiter/applications/:id - Update application status
app.patch('/recruiter/applications/:id', verifyJWT, verifyRole('recruiter'), asyncHandler(async (req, res) => {
  const { status } = req.body;
  const validStatuses = ['reviewing', 'interviewing', 'offered', 'rejected'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: 'Invalid status', code: 'INVALID_STATUS' });
  }

  const objectId = toObjectId(req.params.id);
  if (!objectId) return res.status(400).json({ error: 'Invalid application ID', code: 'INVALID_ID' });

  const application = await db.collection(applicationsCol).findOne({ _id: objectId });
  if (!application) return res.status(404).json({ error: 'Application not found', code: 'NOT_FOUND' });

  // Verify this application is for one of the recruiter's jobs
  const job = await db.collection(jobsCol).findOne({ _id: application.jobId, recruiterId: req.user._id });
  if (!job) return res.status(403).json({ error: 'Not authorized to update this application', code: 'FORBIDDEN' });

  await db.collection(applicationsCol).updateOne(
    { _id: objectId },
    { $set: { status, updatedAt: new Date() } }
  );

  res.json({ success: true, status });
}));

// ===== 7. JOB SEEKER ROUTES =====
// POST /applications - Apply to a job
app.post('/applications', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const { jobId, fullName, email, phone, expectedSalary, portfolio, coverLetter, cvImage } = req.body;

  // Validate required fields
  if (!jobId || !fullName || !email || !phone) {
    return res.status(400).json({ error: 'Missing required fields: jobId, fullName, email, phone', code: 'MISSING_FIELDS' });
  }

  const jobObjectId = toObjectId(jobId);
  if (!jobObjectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });

  // Check if job exists and is accepting applications
  const job = await db.collection(jobsCol).findOne({ _id: jobObjectId, status: { $in: ['approved', 'closed'] } });
  if (!job) return res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });
  if (job.status === 'closed') return res.status(400).json({ error: 'Job is closed and not accepting applications', code: 'JOB_CLOSED' });

  // Check if already applied
  const existing = await db.collection(applicationsCol).findOne({ jobId: jobObjectId, seekerId: req.user._id });
  if (existing) return res.status(409).json({ error: 'You have already applied to this job', code: 'ALREADY_APPLIED' });

  // Check monthly limit
  const effectivePlan = getEffectivePlan(req.user);
  const limit = getLimit('seeker', effectivePlan);
  const monthStart = startOfMonth();
  const monthEnd = endOfMonth();

  const used = await db.collection(applicationsCol).countDocuments({
    seekerId: req.user._id,
    createdAt: { $gte: monthStart, $lte: monthEnd }
  });

  if (used >= limit) {
    return res.status(403).json({ error: 'Monthly application limit reached', code: 'LIMIT_REACHED', used, limit, plan: effectivePlan });
  }

  // Validate CV image if provided
  if (cvImage) {
    if (typeof cvImage !== 'string' || !cvImage.startsWith('data:')) {
      return res.status(400).json({ error: 'CV image must be a base64 data URI', code: 'INVALID_CV_IMAGE' });
    }
    // Check file size (roughly: base64 length * 0.75)
    const sizeInBytes = Math.floor(cvImage.length * 0.75);
    if (sizeInBytes > 2 * 1024 * 1024) {
      return res.status(413).json({ error: 'CV image exceeds 2MB limit', code: 'CV_TOO_LARGE' });
    }
    // Check mime type
    const mimeMatch = cvImage.match(/^data:([^;]+);base64,/);
    if (!mimeMatch || !['image/jpeg', 'image/png', 'image/webp'].includes(mimeMatch[1])) {
      return res.status(400).json({ error: 'CV image must be JPG, PNG, or WEBP', code: 'INVALID_CV_TYPE' });
    }
  }

  const application = {
    jobId: jobObjectId,
    seekerId: req.user._id,
    recruiterId: job.recruiterId,
    fullName,
    email,
    phone,
    expectedSalary: expectedSalary || null,
    portfolio: portfolio || null,
    coverLetter: coverLetter || null,
    cvImage: cvImage || null,
    status: 'applied',
    createdAt: new Date(),
    updatedAt: new Date()
  };

  await db.collection(applicationsCol).insertOne(application);

  res.status(201).json({ success: true, message: 'Application submitted successfully', applicationId: application._id.toString() });
}));

// GET /seeker/applications - List own applications
app.get('/seeker/applications', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const { status, search, page = 1, limit = 10 } = req.query;

  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(50, Math.max(1, parseInt(limit)));

  const query = { seekerId: req.user._id };
  if (status) query.status = status;

  const { skip } = paginate(query, pageNum, limitNum);

  const [items, total] = await Promise.all([
    db.collection(applicationsCol).find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum).toArray(),
    db.collection(applicationsCol).countDocuments(query)
  ]);

  // Get job info for each application
  const jobIds = [...new Set(items.map(a => a.jobId.toString()))];
  const jobs = await db.collection(jobsCol).find({ _id: { $in: jobIds.map(id => toObjectId(id)) } }).project({ title: 1, company: 1, type: 1, location: 1, isRemote: 1, status: 1 }).toArray();
  const jobMap = new Map(jobs.map(j => [j._id.toString(), { title: j.title, company: j.company, type: j.type, location: j.location, isRemote: j.isRemote, status: j.status }]));

  res.json({
    items: items.map(app => ({
      ...app,
      id: app._id.toString(),
      jobId: app.jobId.toString(),
      seekerId: app.seekerId.toString(),
      recruiterId: app.recruiterId.toString(),
      job: jobMap.get(app.jobId.toString())
    })),
    total,
    page: pageNum,
    pages: Math.ceil(total / limitNum)
  });
}));

// GET /seeker/stats - Dashboard stats
app.get('/seeker/stats', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const userId = req.user._id;

  const [savedJobs, totalApplications, interviewing, offered, rejected] = await Promise.all([
    db.collection(savedJobsCol).countDocuments({ seekerId: userId }),
    db.collection(applicationsCol).countDocuments({ seekerId: userId }),
    db.collection(applicationsCol).countDocuments({ seekerId: userId, status: 'interviewing' }),
    db.collection(applicationsCol).countDocuments({ seekerId: userId, status: 'offered' }),
    db.collection(applicationsCol).countDocuments({ seekerId: userId, status: 'rejected' })
  ]);

  const successRate = totalApplications > 0 ? Math.round((offered / totalApplications) * 100) : 0;

  res.json({
    savedJobs,
    totalApplications,
    interviewing,
    offered,
    rejected,
    successRate
  });
}));

// GET /seeker/usage - Current month usage
app.get('/seeker/usage', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const effectivePlan = getEffectivePlan(req.user);
  const limit = getLimit('seeker', effectivePlan);
  const monthStart = startOfMonth();
  const monthEnd = endOfMonth();

  const used = await db.collection(applicationsCol).countDocuments({
    seekerId: req.user._id,
    createdAt: { $gte: monthStart, $lte: monthEnd }
  });

  res.json({ used, limit, plan: effectivePlan, resetsAt: monthEnd });
}));

// GET /seeker/activity - Recent activity
app.get('/seeker/activity', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const { limit = 10 } = req.query;
  const limitNum = Math.min(50, Math.max(1, parseInt(limit)));

  // Get recent applications with status changes
  const applications = await db.collection(applicationsCol)
    .find({ seekerId: req.user._id })
    .sort({ updatedAt: -1 })
    .limit(limitNum)
    .toArray();

  // Get job info
  const jobIds = [...new Set(applications.map(a => a.jobId.toString()))];
  const jobs = await db.collection(jobsCol).find({ _id: { $in: jobIds.map(id => toObjectId(id)) } }).project({ title: 1, company: 1 }).toArray();
  const jobMap = new Map(jobs.map(j => [j._id.toString(), { title: j.title, company: j.company }]));

  const statusLabels = {
    applied: 'Applied',
    reviewing: 'Under Review',
    interviewing: 'Interview Scheduled',
    offered: 'Offer Received',
    rejected: 'Rejected'
  };

  const activity = applications.map(app => ({
    id: app._id.toString(),
    jobId: app.jobId.toString(),
    jobTitle: jobMap.get(app.jobId.toString())?.title || 'Unknown',
    companyName: jobMap.get(app.jobId.toString())?.company?.name || 'Unknown',
    status: app.status,
    statusLabel: statusLabels[app.status] || app.status,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt
  }));

  res.json({ activity });
}));

// Saved Jobs
// GET /seeker/saved-jobs
app.get('/seeker/saved-jobs', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const { filter = 'all' } = req.query;

  const query = { seekerId: req.user._id };
  let sort = { createdAt: -1 };
  if (filter === 'recent') sort = { createdAt: -1 };
  else if (filter === 'oldest') sort = { createdAt: 1 };

  const saved = await db.collection(savedJobsCol).find(query).sort(sort).toArray();

  const jobIds = [...new Set(saved.map(s => s.jobId.toString()))];
  const jobs = await db.collection(jobsCol).find({ _id: { $in: jobIds.map(id => toObjectId(id)) } }).toArray();
  const jobMap = new Map(jobs.map(j => [j._id.toString(), j]));

  const closingSoon = jobs.filter(j => j.deadline && new Date(j.deadline) > new Date() && new Date(j.deadline) < new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)).length;

  res.json({
    items: saved.map(s => {
      const job = jobMap.get(s.jobId.toString());
      return {
        ...s,
        id: s._id.toString(),
        jobId: s.jobId.toString(),
        seekerId: s.seekerId.toString(),
        job: job ? {
          ...job,
          id: job._id.toString(),
          recruiterId: job.recruiterId.toString()
        } : null,
        savedAt: s.createdAt
      };
    }).filter(s => s.job !== null),
    total: saved.length,
    closingSoon
  });
}));

// POST /seeker/saved-jobs/:jobId - Save a job
app.post('/seeker/saved-jobs/:jobId', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const jobObjectId = toObjectId(req.params.jobId);
  if (!jobObjectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });

  const job = await db.collection(jobsCol).findOne({ _id: jobObjectId });
  if (!job) return res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });

  try {
    await db.collection(savedJobsCol).insertOne({
      seekerId: req.user._id,
      jobId: jobObjectId,
      createdAt: new Date()
    });
    res.status(201).json({ success: true, message: 'Job saved' });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'Job already saved', code: 'ALREADY_SAVED' });
    }
    throw error;
  }
}));

// DELETE /seeker/saved-jobs/:jobId - Remove saved job
app.delete('/seeker/saved-jobs/:jobId', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const jobObjectId = toObjectId(req.params.jobId);
  if (!jobObjectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });

  const result = await db.collection(savedJobsCol).deleteOne({ seekerId: req.user._id, jobId: jobObjectId });
  if (result.deletedCount === 0) return res.status(404).json({ error: 'Saved job not found', code: 'NOT_FOUND' });

  res.json({ success: true, message: 'Job removed from saved' });
}));

// PATCH /seeker/settings - Update profile and resume
app.patch('/seeker/settings', verifyJWT, verifyRole('seeker'), asyncHandler(async (req, res) => {
  const { name, phone, headline, location, skills, resumeImage } = req.body;

  const updateData = { updatedAt: new Date() };
  if (name !== undefined) updateData.name = name;
  if (phone !== undefined) updateData.phone = phone;
  if (headline !== undefined) updateData.headline = headline;
  if (location !== undefined) updateData.location = location;
  if (skills !== undefined) {
    if (!Array.isArray(skills)) return res.status(400).json({ error: 'Skills must be an array', code: 'INVALID_SKILLS' });
    updateData.skills = skills.slice(0, 20); // Limit skills
  }
  if (resumeImage !== undefined) {
    if (resumeImage === null) {
      updateData.resumeImage = null;
    } else if (typeof resumeImage === 'string' && resumeImage.startsWith('data:')) {
      const sizeInBytes = Math.floor(resumeImage.length * 0.75);
      if (sizeInBytes > 2 * 1024 * 1024) {
        return res.status(413).json({ error: 'Resume image exceeds 2MB limit', code: 'RESUME_TOO_LARGE' });
      }
      const mimeMatch = resumeImage.match(/^data:([^;]+);base64,/);
      if (!mimeMatch || !['image/jpeg', 'image/png', 'image/webp'].includes(mimeMatch[1])) {
        return res.status(400).json({ error: 'Resume image must be JPG, PNG, or WEBP', code: 'INVALID_RESUME_TYPE' });
      }
      updateData.resumeImage = resumeImage;
    } else {
      return res.status(400).json({ error: 'Invalid resume image format', code: 'INVALID_RESUME_FORMAT' });
    }
  }

  await db.collection(usersCol).updateOne({ _id: req.user._id }, { $set: updateData });

  res.json({ success: true, message: 'Profile updated' });
}));

// ===== 8. ADMIN ROUTES =====
// Will be registered in startServer() after middleware

// ===== 9. PLANS & STRIPE =====
const USD_TO_BDT = 120;

// Helper: get price in cents for Stripe (always USD)
const getPriceInCents = (planId, currency = 'USD') => {
  const plan = PLANS[planId];
  if (!plan) return null;
  return plan.price * 100; // Stripe expects cents
};

// POST /create-checkout-session - Create Stripe checkout session
app.post('/create-checkout-session', verifyJWT, asyncHandler(async (req, res) => {
  const { plan, currency = 'USD' } = req.body;
  const validPlans = ['basic', 'pro', 'ultra'];
  
  if (!validPlans.includes(plan)) {
    return res.status(400).json({ error: 'Invalid plan. Must be basic, pro, or ultra', code: 'INVALID_PLAN' });
  }

  const user = req.user;
  const effectivePlan = getEffectivePlan(user);
  if (effectivePlan === plan) {
    return res.status(400).json({ error: 'You are already on this plan', code: 'SAME_PLAN' });
  }

  const priceInCents = getPriceInCents(plan);
  const planName = PLANS[plan].name;
  const successUrl = `${(CLIENT_URL && CLIENT_URL.includes('pathly-client')) ? CLIENT_URL : 'https://pathly-client.vercel.app'}/payment-success?session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${CLIENT_URL}/pricing`;

  let sessionUrl;

  if (stripe) {
    // Real Stripe mode
    const stripeSession = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'usd', // Stripe only supports USD for now; BDT shown in UI only
          product_data: {
            name: `Pathly ${planName} Plan`,
            description: `${planName} plan - 30 days access`,
          },
          unit_amount: priceInCents,
        },
        quantity: 1,
      }],
      success_url: successUrl,
      cancel_url: cancelUrl,
      client_reference_id: user._id.toString(),
      metadata: {
        userId: user._id.toString(),
        plan,
        currency,
      },
    });
    sessionUrl = stripeSession.url;
  } else {
    // MOCK mode
    const mockSessionId = `mock_${plan}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    sessionUrl = `${CLIENT_URL}/payment-success?mock=1&session_id=${mockSessionId}&plan=${plan}&currency=${currency}`;
    console.log(`[MOCK] Created checkout session: ${mockSessionId} for user ${user.email} (${plan})`);
  }

  res.json({ url: sessionUrl });
}));

// POST /payment-success - Verify payment and activate plan
app.post('/payment-success', verifyJWT, asyncHandler(async (req, res) => {
  const { sessionId } = req.body;
  
  if (!sessionId) {
    return res.status(400).json({ error: 'Missing session_id', code: 'MISSING_SESSION_ID' });
  }

  const user = req.user;
  let paymentData = null;
  let plan = null;

  if (sessionId.startsWith('mock_')) {
    // MOCK mode verification
    const parts = sessionId.split('_');
    plan = parts[1]; // basic, pro, ultra
    if (!PLANS[plan]) {
      return res.status(400).json({ error: 'Invalid plan in mock session', code: 'INVALID_PLAN' });
    }

    // Check idempotency - prevent duplicate processing
    const existingPayment = await db.collection(paymentsCol).findOne({ stripeSessionId: sessionId });
    if (existingPayment) {
      return res.json({ success: true, message: 'Payment already processed', plan });
    }

    paymentData = {
      userId: user._id,
      plan,
      amount: PLANS[plan].price,
      currency: 'USD',
      stripeSessionId: sessionId,
      mode: 'mock',
      status: 'paid',
      createdAt: new Date(),
    };
  } else if (stripe) {
    // Real Stripe verification
    const stripeSession = await stripe.checkout.sessions.retrieve(sessionId);
    
    if (stripeSession.payment_status !== 'paid') {
      return res.status(400).json({ error: 'Payment not completed', code: 'PAYMENT_NOT_PAID' });
    }

    // Verify this session belongs to the current user
    if (stripeSession.client_reference_id !== user._id.toString()) {
      return res.status(403).json({ error: 'Session does not belong to current user', code: 'SESSION_MISMATCH' });
    }

    plan = stripeSession.metadata?.plan;
    if (!plan || !PLANS[plan]) {
      return res.status(400).json({ error: 'Invalid plan in session metadata', code: 'INVALID_PLAN' });
    }

    // Check idempotency
    const existingPayment = await db.collection(paymentsCol).findOne({ stripeSessionId: sessionId });
    if (existingPayment) {
      return res.json({ success: true, message: 'Payment already processed', plan });
    }

    paymentData = {
      userId: user._id,
      plan,
      amount: PLANS[plan].price,
      currency: 'USD',
      stripeSessionId: sessionId,
      mode: 'stripe',
      status: 'paid',
      createdAt: new Date(),
    };
  } else {
    return res.status(400).json({ error: 'Stripe not configured', code: 'STRIPE_NOT_CONFIGURED' });
  }

  // Activate plan (30 days from now)
  const planExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  
  await Promise.all([
    db.collection(usersCol).updateOne(
      { _id: user._id },
      { $set: { plan, planExpiresAt, updatedAt: new Date() } }
    ),
    db.collection(paymentsCol).insertOne(paymentData),
  ]);

  res.json({ success: true, message: 'Plan activated successfully', plan, planExpiresAt });
}));

// GET /my-subscription - Current plan and usage
app.get('/my-subscription', verifyJWT, asyncHandler(async (req, res) => {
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
    plan: effectivePlan,
    planExpiresAt: user.planExpiresAt,
    usage: { used, limit, plan: effectivePlan, resetsAt: monthEnd },
  });
}));

// GET /my-payments - Payment history
app.get('/my-payments', verifyJWT, asyncHandler(async (req, res) => {
  const user = req.user;
  const { page = 1, limit = 20 } = req.query;
  
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(50, Math.max(1, parseInt(limit)));
  const { skip } = paginate({}, pageNum, limitNum);

  const [items, total] = await Promise.all([
    db.collection(paymentsCol).find({ userId: user._id }).sort({ createdAt: -1 }).skip(skip).limit(limitNum).toArray(),
    db.collection(paymentsCol).countDocuments({ userId: user._id })
  ]);

  res.json({
    items: items.map(p => ({
      ...p,
      id: p._id.toString(),
      userId: p.userId.toString()
    })),
    total,
    page: pageNum,
    pages: Math.ceil(total / limitNum)
  });
}));

// ===== 10. SEED DATA =====
async function seedDatabase() {
  const shouldReset = process.env.SEED === 'reset';
  
  // Check if already seeded
  const userCount = await db.collection(usersCol).countDocuments();
  if (userCount > 0 && !shouldReset) {
    console.log('✅ Database already seeded, skipping...');
    return;
  }
  
  if (shouldReset) {
    console.log('🔄 Resetting database...');
    await db.collection(jobsCol).deleteMany({});
    await db.collection(applicationsCol).deleteMany({});
    await db.collection(savedJobsCol).deleteMany({});
    await db.collection(paymentsCol).deleteMany({});
    await db.collection(usersCol).deleteMany({});
    await db.collection('session').deleteMany({});
    await db.collection('account').deleteMany({});
  }
  
  console.log('🌱 Seeding database...');
  
  const now = new Date();
  const monthStart = startOfMonth();
  const monthEnd = endOfMonth();
  const fifteenDaysLater = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  
  // Helper to create users via Better Auth
  const createUser = async (email, password, name, role, companyName, plan = 'free', planExpiresAt = null) => {
    try {
      const result = await auth.api.signUpEmail({
        body: { name, email, password, role, companyName },
        asResponse: true
      });
      
      if (result.status !== 200) {
        const errorData = await result.json();
        throw new Error(`Failed to create user ${email}: ${errorData.message || JSON.stringify(errorData)}`);
      }
      
      const data = await result.json();
      const userId = data.user.id;
      
      // Update plan and planExpiresAt
      const updateData = { plan };
      if (planExpiresAt) updateData.planExpiresAt = planExpiresAt;
      await db.collection(usersCol).updateOne({ _id: new ObjectId(userId) }, { $set: updateData });
      
      return userId;
    } catch (error) {
      if (error.message.includes('USER_ALREADY_EXISTS') || error.message.includes('already exists')) {
        // User exists, get their ID
        const existing = await db.collection(usersCol).findOne({ email });
        if (existing) return existing._id.toString();
      }
      throw error;
    }
  };
  
  // Create demo users
  console.log('👥 Creating demo users...');
  
  // Admin
  const adminId = await createUser('admin@pathly.com', 'Admin@123', 'Admin User', 'seeker', null, 'free');
  await db.collection(usersCol).updateOne({ _id: new ObjectId(adminId) }, { $set: { role: 'admin' } });
  
  // Recruiters
  const alexId = await createUser('alex@techflow.com', 'Recruiter@123', 'Alex Morgan', 'recruiter', 'TechFlow Systems', 'pro', fifteenDaysLater);
  await db.collection(usersCol).updateOne({ _id: new ObjectId(alexId) }, { $set: { role: 'recruiter' } });
  
  const saraId = await createUser('sara@fingrid.com', 'Recruiter@123', 'Sara Khan', 'recruiter', 'FinGrid Solutions', 'basic', fifteenDaysLater);
  await db.collection(usersCol).updateOne({ _id: new ObjectId(saraId) }, { $set: { role: 'recruiter' } });
  
  const ninaId = await createUser('nina@cloudscale.ai', 'Recruiter@123', 'Nina Patel', 'recruiter', 'CloudScale AI', 'ultra', fifteenDaysLater);
  await db.collection(usersCol).updateOne({ _id: new ObjectId(ninaId) }, { $set: { role: 'recruiter' } });
  
  const davidId = await createUser('david@healthai.com', 'Recruiter@123', 'David Lee', 'recruiter', 'HealthAI Corp', 'free'); // Free, 2 jobs this month
  await db.collection(usersCol).updateOne({ _id: new ObjectId(davidId) }, { $set: { role: 'recruiter' } });
  
  // Seekers
  const julianneId = await createUser('julianne@example.com', 'Seeker@123', 'Julianne Moore', 'seeker', null, 'pro', fifteenDaysLater);
  const robertId = await createUser('robert@example.com', 'Seeker@123', 'Robert Downey', 'seeker', null, 'basic', fifteenDaysLater);
  const emmaId = await createUser('emma@example.com', 'Seeker@123', 'Emma Stone', 'seeker', null, 'free'); // Free, 3 applications this month
  const chrisId = await createUser('chris@example.com', 'Seeker@123', 'Chris Pratt', 'seeker', null, 'ultra', fifteenDaysLater);
  
  console.log('✅ Users created');
  
  // Create jobs (16 jobs as per spec)
  console.log('💼 Creating jobs...');
  
  const jobs = [
    {
      title: 'Senior Product Designer',
      company: { name: 'TechFlow Systems', industry: 'Technology', website: 'https://techflow.com', about: 'TechFlow Systems builds innovative SaaS solutions for modern businesses.', size: '51-200' },
      category: 'Design',
      type: 'Full-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 90000,
      salaryMax: 130000,
      currency: 'USD',
      experience: 'Senior (5+ years)',
      description: 'We are looking for a Senior Product Designer to join our growing design team. You will lead the design of our core product, working closely with product managers and engineers to create intuitive, beautiful user experiences. This role involves end-to-end design ownership from research and ideation to high-fidelity prototypes and design systems.\n\nYou will be responsible for conducting user research, creating wireframes and prototypes, and ensuring design consistency across our platform. The ideal candidate has a strong portfolio demonstrating complex B2B SaaS design experience and a deep understanding of user-centered design principles.',
      responsibilities: [
        'Lead end-to-end design process for key product features',
        'Conduct user research and usability testing',
        'Create and maintain design system components',
        'Collaborate with PMs and engineers on product strategy',
        'Mentor junior designers and establish design best practices',
        'Present design decisions to stakeholders and leadership'
      ],
      skills: ['Figma', 'Design Systems', 'User Research', 'Prototyping', 'UI/UX', 'Accessibility'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'learning', label: 'Learning Budget' },
        { icon: 'pto', label: 'Unlimited PTO' }
      ],
      deadline: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(alexId),
      createdAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Full Stack Engineer (Next.js)',
      company: { name: 'TechFlow Systems', industry: 'Technology', website: 'https://techflow.com', about: 'TechFlow Systems builds innovative SaaS solutions for modern businesses.', size: '51-200' },
      category: 'Engineering',
      type: 'Full-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 85000,
      salaryMax: 120000,
      currency: 'USD',
      experience: 'Mid-Senior (3+ years)',
      description: 'Join our engineering team to build scalable web applications using Next.js, React, and Node.js. You will work on our core platform, implementing new features, optimizing performance, and ensuring code quality through testing and code reviews. We value clean code, modern practices, and continuous learning.\n\nThe ideal candidate has strong experience with React/Next.js, TypeScript, and backend development with Node.js. Experience with databases (PostgreSQL, MongoDB) and cloud platforms (AWS, Vercel) is a plus.',
      responsibilities: [
        'Develop and maintain web applications using Next.js and React',
        'Build and optimize RESTful APIs and GraphQL endpoints',
        'Write clean, tested, and documented code',
        'Participate in code reviews and architectural discussions',
        'Collaborate with designers to implement pixel-perfect UIs',
        'Monitor and improve application performance'
      ],
      skills: ['Next.js', 'React', 'TypeScript', 'Node.js', 'PostgreSQL', 'Tailwind CSS'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'equity', label: 'Stock Options' },
        { icon: 'learning', label: 'Learning Budget' }
      ],
      deadline: new Date(now.getTime() + 25 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(alexId),
      createdAt: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Data Analyst',
      company: { name: 'FinGrid Solutions', industry: 'FinTech', website: 'https://fingrid.com', about: 'FinGrid Solutions provides advanced financial analytics and reporting tools for enterprises.', size: '201-500' },
      category: 'Data',
      type: 'Full-time',
      location: 'Dhaka, Bangladesh',
      isRemote: false,
      salaryMin: 55000,
      salaryMax: 80000,
      currency: 'USD',
      experience: 'Mid (2-4 years)',
      description: 'We are seeking a Data Analyst to join our analytics team. You will be responsible for collecting, processing, and analyzing large datasets to provide actionable insights for our clients. You will work with financial data, build dashboards, and collaborate with data scientists and engineers.\n\nThe role requires strong SQL skills, experience with visualization tools (Tableau, Power BI, or similar), and the ability to communicate complex findings to non-technical stakeholders. FinTech experience is a plus.',
      responsibilities: [
        'Collect, clean, and analyze financial datasets',
        'Build and maintain interactive dashboards and reports',
        'Collaborate with data scientists on predictive models',
        'Present findings to clients and internal stakeholders',
        'Develop automated data pipelines and workflows',
        'Ensure data quality and accuracy across all sources'
      ],
      skills: ['SQL', 'Python', 'Tableau', 'Power BI', 'Excel', 'Statistics'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'learning', label: 'Learning Budget' },
        { icon: 'pto', label: 'Generous PTO' },
        { icon: 'flexible', label: 'Hybrid Work' }
      ],
      deadline: new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(saraId),
      createdAt: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Backend Engineer (Node.js)',
      company: { name: 'FinGrid Solutions', industry: 'FinTech', website: 'https://fingrid.com', about: 'FinGrid Solutions provides advanced financial analytics and reporting tools for enterprises.', size: '201-500' },
      category: 'Engineering',
      type: 'Full-time',
      location: 'London, UK',
      isRemote: false,
      salaryMin: 95000,
      salaryMax: 135000,
      currency: 'USD',
      experience: 'Senior (5+ years)',
      description: 'We are looking for a Backend Engineer to design and build robust, scalable APIs and services for our financial analytics platform. You will work on high-performance systems handling millions of transactions, ensuring reliability, security, and compliance with financial regulations.\n\nExperience with Node.js, TypeScript, PostgreSQL, and cloud infrastructure (AWS/GCP) is required. Knowledge of financial systems, message queues, and microservices architecture is highly valued.',
      responsibilities: [
        'Design and implement scalable backend services and APIs',
        'Optimize database queries and ensure data integrity',
        'Implement security best practices and compliance measures',
        'Build monitoring, logging, and alerting systems',
        'Collaborate with frontend and data teams on integrations',
        'Participate in on-call rotation for critical systems'
      ],
      skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis', 'AWS', 'Docker', 'Kubernetes'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'equity', label: 'Stock Options' },
        { icon: 'learning', label: 'Learning Budget' },
        { icon: 'pto', label: 'Unlimited PTO' }
      ],
      deadline: new Date(now.getTime() + 35 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(saraId),
      createdAt: new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Machine Learning Engineer',
      company: { name: 'CloudScale AI', industry: 'Artificial Intelligence', website: 'https://cloudscale.ai', about: 'CloudScale AI develops cutting-edge machine learning solutions for enterprise clients.', size: '51-200' },
      category: 'Data',
      type: 'Full-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 120000,
      salaryMax: 170000,
      currency: 'USD',
      experience: 'Senior (5+ years)',
      description: 'Join our ML team to build and deploy production machine learning models at scale. You will work on NLP, computer vision, and predictive analytics projects for diverse enterprise clients. We use modern MLOps practices with Kubernetes, Kubeflow, and cloud-native tooling.\n\nThe ideal candidate has deep experience with PyTorch/TensorFlow, model deployment, feature engineering, and ML pipeline automation. Publications or open-source contributions are a plus.',
      responsibilities: [
        'Design, train, and optimize ML models for production',
        'Build and maintain ML pipelines and feature stores',
        'Implement MLOps best practices (CI/CD, monitoring, versioning)',
        'Collaborate with data engineers on data infrastructure',
        'Research and prototype new ML techniques',
        'Mentor junior ML engineers and data scientists'
      ],
      skills: ['PyTorch', 'TensorFlow', 'Python', 'Kubernetes', 'MLOps', 'NLP', 'Computer Vision'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'equity', label: 'Stock Options' },
        { icon: 'learning', label: 'Conference Budget' }
      ],
      deadline: new Date(now.getTime() + 40 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(ninaId),
      createdAt: new Date(now.getTime() - 18 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 18 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'DevOps Engineer',
      company: { name: 'CloudScale AI', industry: 'Artificial Intelligence', website: 'https://cloudscale.ai', about: 'CloudScale AI develops cutting-edge machine learning solutions for enterprise clients.', size: '51-200' },
      category: 'Engineering',
      type: 'Contract',
      location: 'Remote',
      isRemote: true,
      salaryMin: 80000,
      salaryMax: 110000,
      currency: 'USD',
      experience: 'Mid-Senior (3+ years)',
      description: 'We need a DevOps Engineer to manage and improve our cloud infrastructure and CI/CD pipelines. You will work with Kubernetes, Terraform, and AWS/GCP to ensure high availability, scalability, and security of our ML platform. This is a 6-month contract with potential for extension.\n\nExperience with infrastructure as code, container orchestration, and monitoring stacks (Prometheus, Grafana) is required. Familiarity with ML workloads (GPU scheduling, model serving) is a bonus.',
      responsibilities: [
        'Manage and optimize Kubernetes clusters on AWS/GCP',
        'Build and maintain CI/CD pipelines for ML and web services',
        'Implement infrastructure as code with Terraform',
        'Set up monitoring, logging, and alerting',
        'Optimize cloud costs and resource utilization',
        'Ensure security compliance and access control'
      ],
      skills: ['Kubernetes', 'Terraform', 'AWS', 'GCP', 'Docker', 'Prometheus', 'Grafana', 'CI/CD'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'learning', label: 'Learning Budget' }
      ],
      deadline: new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(ninaId),
      createdAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Clinical Data Scientist',
      company: { name: 'HealthAI Corp', industry: 'HealthTech', website: 'https://healthai.com', about: 'HealthAI Corp applies AI to improve healthcare outcomes and clinical decision-making.', size: '51-200' },
      category: 'Data',
      type: 'Full-time',
      location: 'Boston, MA',
      isRemote: false,
      salaryMin: 100000,
      salaryMax: 140000,
      currency: 'USD',
      experience: 'Senior (5+ years)',
      description: 'We are looking for a Clinical Data Scientist to work on real-world evidence studies and clinical trial analytics. You will analyze electronic health records, claims data, and genomic data to generate insights for pharmaceutical and healthcare partners. This role requires domain knowledge in healthcare and experience with regulatory requirements (HIPAA, FDA).\n\nYou will collaborate with clinicians, biostatisticians, and engineers to design studies, build analytical datasets, and develop predictive models for patient outcomes.',
      responsibilities: [
        'Analyze clinical and real-world healthcare data',
        'Design and execute observational studies',
        'Build predictive models for patient outcomes',
        'Ensure compliance with HIPAA and research ethics',
        'Collaborate with clinical and regulatory teams',
        'Publish findings in peer-reviewed journals and conferences'
      ],
      skills: ['Python', 'R', 'SQL', 'SAS', 'Clinical Trials', 'HIPAA', 'Statistics', 'Machine Learning'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'learning', label: 'Conference Budget' },
        { icon: 'pto', label: 'Generous PTO' }
      ],
      deadline: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(davidId),
      createdAt: new Date(now.getTime() - 22 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 22 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Product Manager',
      company: { name: 'HealthAI Corp', industry: 'HealthTech', website: 'https://healthai.com', about: 'HealthAI Corp applies AI to improve healthcare outcomes and clinical decision-making.', size: '51-200' },
      category: 'Product',
      type: 'Full-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 105000,
      salaryMax: 145000,
      currency: 'USD',
      experience: 'Senior (5+ years)',
      description: 'We are seeking a Product Manager to lead the development of our clinical AI products. You will define product strategy, work with cross-functional teams (engineering, clinical, design, sales), and drive the roadmap from ideation to launch. Experience in HealthTech, SaaS, and AI/ML products is required.\n\nYou will be the voice of the customer, conducting user research, analyzing market trends, and making data-driven product decisions. Strong communication and stakeholder management skills are essential.',
      responsibilities: [
        'Define and execute product strategy for clinical AI products',
        'Conduct user research and competitive analysis',
        'Prioritize features and manage product roadmap',
        'Collaborate with engineering, design, and clinical teams',
        'Define and track key product metrics (KPIs, OKRs)',
        'Work with sales and marketing on go-to-market strategy'
      ],
      skills: ['Product Strategy', 'HealthTech', 'AI/ML', 'Agile', 'User Research', 'Data Analysis', 'Roadmapping'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'equity', label: 'Stock Options' },
        { icon: 'learning', label: 'Learning Budget' }
      ],
      deadline: new Date(now.getTime() + 28 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(davidId),
      createdAt: new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'UI/UX Design Intern',
      company: { name: 'TechFlow Systems', industry: 'Technology', website: 'https://techflow.com', about: 'TechFlow Systems builds innovative SaaS solutions for modern businesses.', size: '51-200' },
      category: 'Design',
      type: 'Internship',
      location: 'Dhaka, Bangladesh',
      isRemote: false,
      salaryMin: 6000,
      salaryMax: 9000,
      currency: 'USD',
      experience: 'Entry (0-1 years)',
      description: 'We are offering a UI/UX Design Internship for students and recent graduates passionate about product design. You will work alongside senior designers on real projects, learning the end-to-end design process from research to handoff. This is a 3-month paid internship with potential for full-time conversion.\n\nYou will assist with user research, wireframing, prototyping, and design system maintenance. Mentorship and portfolio review sessions are included.',
      responsibilities: [
        'Assist with user research and usability testing',
        'Create wireframes, mockups, and prototypes in Figma',
        'Support design system component development',
        'Collaborate with designers and engineers on handoff',
        'Participate in design critiques and reviews',
        'Document design decisions and specifications'
      ],
      skills: ['Figma', 'Wireframing', 'Prototyping', 'User Research', 'Design Systems', 'HTML/CSS'],
      benefits: [
        { icon: 'learning', label: 'Mentorship Program' },
        { icon: 'flexible', label: 'Flexible Schedule' },
        { icon: 'health', label: 'Health Insurance' }
      ],
      deadline: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(alexId),
      createdAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Digital Marketing Manager',
      company: { name: 'FinGrid Solutions', industry: 'FinTech', website: 'https://fingrid.com', about: 'FinGrid Solutions provides advanced financial analytics and reporting tools for enterprises.', size: '201-500' },
      category: 'Marketing',
      type: 'Part-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 30000,
      salaryMax: 45000,
      currency: 'USD',
      experience: 'Mid (2-4 years)',
      description: 'We are looking for a part-time Digital Marketing Manager to lead our online marketing efforts. You will manage SEO, content marketing, paid advertising, and social media campaigns to drive growth and brand awareness in the FinTech space. This is a 20-hour/week role with flexible schedule.\n\nExperience with B2B marketing, marketing automation (HubSpot, Marketo), and analytics (Google Analytics, Mixpanel) is required. FinTech or SaaS marketing experience is a strong plus.',
      responsibilities: [
        'Develop and execute digital marketing strategy',
        'Manage SEO, SEM, and content marketing programs',
        'Run and optimize paid advertising campaigns',
        'Analyze marketing performance and ROI',
        'Collaborate with sales on lead generation',
        'Manage marketing budget and vendor relationships'
      ],
      skills: ['SEO', 'SEM', 'Content Marketing', 'HubSpot', 'Google Analytics', 'Social Media', 'B2B Marketing'],
      benefits: [
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'learning', label: 'Learning Budget' }
      ],
      deadline: new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000),
      status: 'approved',
      recruiterId: new ObjectId(saraId),
      createdAt: new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Customer Support Specialist',
      company: { name: 'CloudScale AI', industry: 'Artificial Intelligence', website: 'https://cloudscale.ai', about: 'CloudScale AI develops cutting-edge machine learning solutions for enterprise clients.', size: '51-200' },
      category: 'Support',
      type: 'Full-time',
      location: 'Dhaka, Bangladesh',
      isRemote: false,
      salaryMin: 20000,
      salaryMax: 30000,
      currency: 'USD',
      experience: 'Entry (0-1 years)',
      description: 'Join our customer success team as a Support Specialist. You will be the first point of contact for our enterprise clients, helping them with technical issues, onboarding, and feature requests. This role involves ticket management, live chat support, and creating knowledge base articles.\n\nWe are looking for someone with excellent communication skills, technical aptitude, and a customer-first mindset. Experience with SaaS support tools (Zendesk, Intercom) is a plus.',
      responsibilities: [
        'Respond to customer inquiries via email, chat, and phone',
        'Troubleshoot technical issues and escalate when needed',
        'Onboard new customers and conduct product demos',
        'Create and maintain knowledge base documentation',
        'Track and report on support metrics (CSAT, response time)',
        'Collaborate with engineering on bug reports and feature requests'
      ],
      skills: ['Customer Support', 'Zendesk', 'Intercom', 'Technical Troubleshooting', 'Communication', 'SaaS'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'learning', label: 'Learning Budget' },
        { icon: 'pto', label: 'Generous PTO' },
        { icon: 'flexible', label: 'Shift Flexibility' }
      ],
      deadline: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000), // Past deadline
      status: 'closed',
      recruiterId: new ObjectId(ninaId),
      createdAt: new Date(now.getTime() - 35 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Content Strategist',
      company: { name: 'TechFlow Systems', industry: 'Technology', website: 'https://techflow.com', about: 'TechFlow Systems builds innovative SaaS solutions for modern businesses.', size: '51-200' },
      category: 'Marketing',
      type: 'Contract',
      location: 'Remote',
      isRemote: true,
      salaryMin: 45000,
      salaryMax: 65000,
      currency: 'USD',
      experience: 'Mid (2-4 years)',
      description: 'We need a Content Strategist to develop and execute our content marketing strategy. You will create blog posts, whitepapers, case studies, and technical documentation for our developer audience. This is a 6-month contract with flexible hours.\n\nExperience with technical writing, SEO, and developer-focused content is required. You should be comfortable translating complex technical concepts into clear, engaging content.',
      responsibilities: [
        'Develop content strategy aligned with business goals',
        'Write and edit blog posts, whitepapers, and case studies',
        'Optimize content for SEO and conversion',
        'Manage content calendar and editorial workflow',
        'Collaborate with engineering on technical documentation',
        'Analyze content performance and iterate'
      ],
      skills: ['Content Strategy', 'Technical Writing', 'SEO', 'Copywriting', 'CMS', 'Analytics'],
      benefits: [
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'learning', label: 'Learning Budget' }
      ],
      deadline: new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000),
      status: 'pending',
      recruiterId: new ObjectId(alexId),
      createdAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Frontend Developer (React)',
      company: { name: 'FinGrid Solutions', industry: 'FinTech', website: 'https://fingrid.com', about: 'FinGrid Solutions provides advanced financial analytics and reporting tools for enterprises.', size: '201-500' },
      category: 'Engineering',
      type: 'Full-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 75000,
      salaryMax: 105000,
      currency: 'USD',
      experience: 'Mid (2-4 years)',
      description: 'We are hiring a Frontend Developer to build beautiful, performant user interfaces for our financial analytics platform. You will work with React, TypeScript, and modern CSS to create data visualizations, dashboards, and interactive tools. Experience with charting libraries (D3, Recharts, Chart.js) is a plus.\n\nYou will collaborate with designers, backend engineers, and product managers to deliver pixel-perfect, accessible interfaces. Strong attention to detail and passion for UX are essential.',
      responsibilities: [
        'Build responsive, accessible UI components with React/TypeScript',
        'Implement data visualizations and interactive dashboards',
        'Optimize frontend performance and bundle size',
        'Write unit and integration tests',
        'Collaborate with designers on design system implementation',
        'Participate in code reviews and architectural decisions'
      ],
      skills: ['React', 'TypeScript', 'Tailwind CSS', 'D3.js', 'Recharts', 'Testing Library', 'Next.js'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'equity', label: 'Stock Options' },
        { icon: 'learning', label: 'Learning Budget' }
      ],
      deadline: new Date(now.getTime() + 25 * 24 * 60 * 60 * 1000),
      status: 'pending',
      recruiterId: new ObjectId(saraId),
      createdAt: new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Data Engineer',
      company: { name: 'CloudScale AI', industry: 'Artificial Intelligence', website: 'https://cloudscale.ai', about: 'CloudScale AI develops cutting-edge machine learning solutions for enterprise clients.', size: '51-200' },
      category: 'Data',
      type: 'Full-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 100000,
      salaryMax: 140000,
      currency: 'USD',
      experience: 'Senior (5+ years)',
      description: 'We are seeking a Data Engineer to build and maintain our data infrastructure for ML and analytics workloads. You will design data pipelines, manage data lakes, and ensure data quality and governance. Experience with Spark, Airflow, and cloud data warehouses (Snowflake, BigQuery) is required.\n\nYou will work closely with ML engineers and data scientists to enable fast, reliable access to training and inference data. Knowledge of MLOps and feature stores is a plus.',
      responsibilities: [
        'Design and build scalable data pipelines and ETL processes',
        'Manage data lake and warehouse architecture',
        'Implement data quality checks and monitoring',
        'Optimize query performance and cost',
        'Collaborate with ML team on feature engineering',
        'Ensure data governance and compliance (GDPR, CCPA)'
      ],
      skills: ['Python', 'Spark', 'Airflow', 'SQL', 'Snowflake', 'BigQuery', 'Kafka', 'Docker', 'Kubernetes'],
      benefits: [
        { icon: 'health', label: 'Health Insurance' },
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' },
        { icon: 'equity', label: 'Stock Options' },
        { icon: 'learning', label: 'Conference Budget' }
      ],
      deadline: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      status: 'pending',
      recruiterId: new ObjectId(ninaId),
      createdAt: new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Work From Home — Earn Big Fast',
      company: { name: 'FinGrid Solutions', industry: 'FinTech', website: 'https://fingrid.com', about: 'FinGrid Solutions provides advanced financial analytics and reporting tools for enterprises.', size: '201-500' },
      category: 'Marketing',
      type: 'Part-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 5000,
      salaryMax: 200000,
      currency: 'USD',
      experience: 'Entry (0-1 years)',
      description: 'This is a misleading job posting used for testing the rejection flow. It promises unrealistic earnings with vague responsibilities.',
      responsibilities: [
        'Work from home',
        'Earn money fast',
        'No experience needed'
      ],
      skills: ['Sales', 'Marketing'],
      benefits: [
        { icon: 'flexible', label: 'Flexible Hours' },
        { icon: 'remote', label: 'Fully Remote' }
      ],
      deadline: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
      status: 'rejected',
      rejectReason: 'Misleading salary claims; please provide realistic compensation and clear responsibilities.',
      recruiterId: new ObjectId(saraId),
      createdAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000)
    },
    {
      title: 'Senior Engineer',
      company: { name: 'TechFlow Systems', industry: 'Technology', website: 'https://techflow.com', about: 'TechFlow Systems builds innovative SaaS solutions for modern businesses.', size: '51-200' },
      category: 'Engineering',
      type: 'Full-time',
      location: 'Remote',
      isRemote: true,
      salaryMin: 0,
      salaryMax: 0,
      currency: 'USD',
      experience: 'Senior (5+ years)',
      description: 'This is a vague job posting used for testing the rejection flow. It lacks description, responsibilities, required skills, and salary range.',
      responsibilities: [],
      skills: [],
      benefits: [],
      deadline: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
      status: 'rejected',
      rejectReason: 'Description too vague. Add responsibilities, required skills and salary range.',
      recruiterId: new ObjectId(alexId),
      createdAt: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000)
    }
  ];
  
  const jobResults = await db.collection(jobsCol).insertMany(jobs);
  const jobIds = Object.values(jobResults.insertedIds).map(id => id.toString());
  console.log(`✅ ${jobs.length} jobs created`);
  
  // Create applications (12 applications)
  console.log('📝 Creating applications...');
  
  const placeholderCvImage = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cmVjdCB3aWR0aD0iMTAwJSIgaGVpZ2h0PSIxMDAlIiBmaWxsPSIjMTIxNTE5Ii8+PHRleHQgeD0iNTAlIiB5PSI1MCUiIGZvbnQtZmFtaWx5PSJBcmlhbCIgZm9udC1zaXplPSIxNCIgZmlsbD0iIzlBQTNCOCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZHk9Ii4zZW0iPkNWIEltYWdlPC90ZXh0Pjwvc3ZnPg==';
  
  const applications = [
    {
      jobId: new ObjectId(jobIds[0]), // Senior Product Designer
      seekerId: new ObjectId(julianneId),
      recruiterId: new ObjectId(alexId),
      fullName: 'Julianne Moore',
      email: 'julianne@example.com',
      phone: '+1-555-0101',
      expectedSalary: 110000,
      portfolio: 'https://julianne.design',
      coverLetter: 'I am excited to apply for the Senior Product Designer role at TechFlow Systems. With 6+ years of experience designing B2B SaaS products, I have a deep understanding of complex user workflows and design systems.',
      cvImage: placeholderCvImage,
      status: 'offered',
      createdAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[1]), // Full Stack Engineer
      seekerId: new ObjectId(robertId),
      recruiterId: new ObjectId(alexId),
      fullName: 'Robert Downey',
      email: 'robert@example.com',
      phone: '+1-555-0102',
      expectedSalary: 100000,
      portfolio: 'https://github.com/robertdowney',
      coverLetter: 'I have been building full-stack applications with Next.js and Node.js for 4 years. I am particularly interested in TechFlow\'s mission to simplify SaaS development.',
      cvImage: placeholderCvImage,
      status: 'interviewing',
      createdAt: new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[2]), // Data Analyst
      seekerId: new ObjectId(emmaId),
      recruiterId: new ObjectId(saraId),
      fullName: 'Emma Stone',
      email: 'emma@example.com',
      phone: '+1-555-0103',
      expectedSalary: 65000,
      portfolio: 'https://emma.data',
      coverLetter: 'I am a data analyst with 3 years of experience in financial analytics. I have strong SQL and Tableau skills and am eager to contribute to FinGrid\'s analytics platform.',
      cvImage: placeholderCvImage,
      status: 'applied',
      createdAt: new Date(monthStart.getTime() + 2 * 24 * 60 * 60 * 1000), // Current month
      updatedAt: new Date(monthStart.getTime() + 2 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[3]), // Backend Engineer
      seekerId: new ObjectId(chrisId),
      recruiterId: new ObjectId(saraId),
      fullName: 'Chris Pratt',
      email: 'chris@example.com',
      phone: '+1-555-0104',
      expectedSalary: 115000,
      portfolio: 'https://chris.dev',
      coverLetter: 'Senior backend engineer with 7 years of experience in Node.js, PostgreSQL, and AWS. I have built high-throughput financial systems and am excited about FinGrid\'s scale challenges.',
      cvImage: placeholderCvImage,
      status: 'reviewing',
      createdAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[4]), // ML Engineer
      seekerId: new ObjectId(julianneId),
      recruiterId: new ObjectId(ninaId),
      fullName: 'Julianne Moore',
      email: 'julianne@example.com',
      phone: '+1-555-0101',
      expectedSalary: 140000,
      portfolio: 'https://julianne.design',
      coverLetter: 'While my background is in design, I have been learning ML and am fascinated by CloudScale AI\'s work. I bring a unique perspective on human-centered AI.',
      cvImage: placeholderCvImage,
      status: 'rejected',
      createdAt: new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[5]), // DevOps Engineer
      seekerId: new ObjectId(robertId),
      recruiterId: new ObjectId(ninaId),
      fullName: 'Robert Downey',
      email: 'robert@example.com',
      phone: '+1-555-0102',
      expectedSalary: 95000,
      portfolio: 'https://github.com/robertdowney',
      coverLetter: 'DevOps engineer with 4 years of Kubernetes and AWS experience. I have managed ML workloads on EKS and am familiar with Kubeflow.',
      cvImage: placeholderCvImage,
      status: 'offered',
      createdAt: new Date(now.getTime() - 18 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[6]), // Clinical Data Scientist
      seekerId: new ObjectId(emmaId),
      recruiterId: new ObjectId(davidId),
      fullName: 'Emma Stone',
      email: 'emma@example.com',
      phone: '+1-555-0103',
      expectedSalary: 120000,
      portfolio: 'https://emma.data',
      coverLetter: 'Data scientist with healthcare analytics experience. I have worked with EHR data and clinical trial datasets. Very interested in HealthAI\'s mission.',
      cvImage: placeholderCvImage,
      status: 'interviewing',
      createdAt: new Date(monthStart.getTime() + 5 * 24 * 60 * 60 * 1000), // Current month
      updatedAt: new Date(monthStart.getTime() + 5 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[7]), // Product Manager
      seekerId: new ObjectId(chrisId),
      recruiterId: new ObjectId(davidId),
      fullName: 'Chris Pratt',
      email: 'chris@example.com',
      phone: '+1-555-0104',
      expectedSalary: 125000,
      portfolio: 'https://chris.dev',
      coverLetter: 'Product manager with 6 years in HealthTech. I have launched AI-powered clinical tools and understand the regulatory landscape.',
      cvImage: placeholderCvImage,
      status: 'reviewing',
      createdAt: new Date(now.getTime() - 22 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[0]), // Senior Product Designer (duplicate application test)
      seekerId: new ObjectId(emmaId),
      recruiterId: new ObjectId(alexId),
      fullName: 'Emma Stone',
      email: 'emma@example.com',
      phone: '+1-555-0103',
      expectedSalary: 105000,
      portfolio: 'https://emma.data',
      coverLetter: 'I would love to join TechFlow as a designer. My data background gives me a unique analytical approach to design decisions.',
      cvImage: placeholderCvImage,
      status: 'applied',
      createdAt: new Date(monthStart.getTime() + 10 * 24 * 60 * 60 * 1000), // Current month - 3rd application for Emma
      updatedAt: new Date(monthStart.getTime() + 10 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[8]), // UI/UX Design Intern
      seekerId: new ObjectId(robertId),
      recruiterId: new ObjectId(alexId),
      fullName: 'Robert Downey',
      email: 'robert@example.com',
      phone: '+1-555-0102',
      expectedSalary: 7000,
      portfolio: 'https://github.com/robertdowney',
      coverLetter: 'Recent graduate looking for an internship to apply my design skills in a real SaaS environment.',
      cvImage: placeholderCvImage,
      status: 'rejected',
      createdAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[9]), // Digital Marketing Manager
      seekerId: new ObjectId(julianneId),
      recruiterId: new ObjectId(saraId),
      fullName: 'Julianne Moore',
      email: 'julianne@example.com',
      phone: '+1-555-0101',
      expectedSalary: 38000,
      portfolio: 'https://julianne.design',
      coverLetter: 'Designer transitioning to marketing. I understand user psychology and can apply design thinking to marketing campaigns.',
      cvImage: placeholderCvImage,
      status: 'applied',
      createdAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000)
    },
    {
      jobId: new ObjectId(jobIds[10]), // Customer Support Specialist (closed job)
      seekerId: new ObjectId(chrisId),
      recruiterId: new ObjectId(ninaId),
      fullName: 'Chris Pratt',
      email: 'chris@example.com',
      phone: '+1-555-0104',
      expectedSalary: 25000,
      portfolio: 'https://chris.dev',
      coverLetter: 'Experienced in customer support for technical products. Looking for a stable role in a growing AI company.',
      cvImage: placeholderCvImage,
      status: 'applied',
      createdAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    }
  ];
  
  await db.collection(applicationsCol).insertMany(applications);
  console.log(`✅ ${applications.length} applications created`);
  
  // Create saved jobs
  console.log('🔖 Creating saved jobs...');
  
  const savedJobs = [
    { seekerId: new ObjectId(julianneId), jobId: new ObjectId(jobIds[2]), createdAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000) }, // Data Analyst
    { seekerId: new ObjectId(julianneId), jobId: new ObjectId(jobIds[5]), createdAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000) }, // DevOps Engineer
    { seekerId: new ObjectId(robertId), jobId: new ObjectId(jobIds[0]), createdAt: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000) }, // Senior Product Designer
    { seekerId: new ObjectId(robertId), jobId: new ObjectId(jobIds[10]), createdAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000) }, // Customer Support Specialist (closed)
    { seekerId: new ObjectId(emmaId), jobId: new ObjectId(jobIds[4]), createdAt: new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000) }, // ML Engineer
    { seekerId: new ObjectId(emmaId), jobId: new ObjectId(jobIds[1]), createdAt: new Date(monthStart.getTime() + 1 * 24 * 60 * 60 * 1000) }, // Full Stack Engineer (recent)
    { seekerId: new ObjectId(chrisId), jobId: new ObjectId(jobIds[6]), createdAt: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000) }, // Clinical Data Scientist
    { seekerId: new ObjectId(chrisId), jobId: new ObjectId(jobIds[7]), createdAt: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000) } // Product Manager
  ];
  
  await db.collection(savedJobsCol).insertMany(savedJobs);
  console.log(`✅ ${savedJobs.length} saved jobs created`);
  
  // Create payments
  console.log('💳 Creating payments...');
  
  const payments = [
    { userId: new ObjectId(julianneId), plan: 'pro', amount: 19, currency: 'USD', stripeSessionId: 'mock_session_julianne_pro', mode: 'mock', status: 'paid', createdAt: new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000) },
    { userId: new ObjectId(robertId), plan: 'basic', amount: 9, currency: 'USD', stripeSessionId: 'mock_session_robert_basic', mode: 'mock', status: 'paid', createdAt: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) },
    { userId: new ObjectId(chrisId), plan: 'ultra', amount: 39, currency: 'USD', stripeSessionId: 'mock_session_chris_ultra', mode: 'mock', status: 'paid', createdAt: new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000) },
    { userId: new ObjectId(alexId), plan: 'pro', amount: 19, currency: 'USD', stripeSessionId: 'mock_session_alex_pro', mode: 'mock', status: 'paid', createdAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000) },
    { userId: new ObjectId(saraId), plan: 'basic', amount: 9, currency: 'USD', stripeSessionId: 'mock_session_sara_basic', mode: 'mock', status: 'paid', createdAt: new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000) },
    { userId: new ObjectId(ninaId), plan: 'ultra', amount: 39, currency: 'USD', stripeSessionId: 'mock_session_nina_ultra', mode: 'mock', status: 'paid', createdAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000) },
    { userId: new ObjectId(emmaId), plan: 'basic', amount: 9, currency: 'USD', stripeSessionId: 'mock_session_emma_failed', mode: 'mock', status: 'failed', createdAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000) }
  ];
  
  await db.collection(paymentsCol).insertMany(payments);
  console.log(`✅ ${payments.length} payments created`);
  
  // Print account list
  console.log('\n📋 Demo Accounts:');
  console.log('┌─────────────┬──────────────────────────────┬──────────────┬─────────┬─────────┐');
  console.log('│ Role        │ Email                        │ Password     │ Plan    │ Note    │');
  console.log('├─────────────┼──────────────────────────────┼──────────────┼─────────┼─────────┤');
  console.log('│ Admin       │ admin@pathly.com             │ Admin@123    │ —       │         │');
  console.log('│ Recruiter   │ alex@techflow.com            │ Recruiter@123│ Pro     │         │');
  console.log('│ Recruiter   │ sara@fingrid.com             │ Recruiter@123│ Basic   │         │');
  console.log('│ Recruiter   │ nina@cloudscale.ai           │ Recruiter@123│ Ultra Pro│        │');
  console.log('│ Recruiter   │ david@healthai.com           │ Recruiter@123│ Free    │ 2 jobs  │');
  console.log('│ Seeker      │ julianne@example.com         │ Seeker@123   │ Pro     │         │');
  console.log('│ Seeker      │ robert@example.com           │ Seeker@123   │ Basic   │         │');
  console.log('│ Seeker      │ emma@example.com             │ Seeker@123   │ Free    │ 3 apps  │');
  console.log('│ Seeker      │ chris@example.com            │ Seeker@123   │ Ultra Pro│        │');
  console.log('└─────────────┴──────────────────────────────┴──────────────┴─────────┴─────────┘');
  console.log('\n🌱 Seeding completed successfully!');
}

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
  
  // Run seed
  await seedDatabase();
  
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

  console.log('[DEBUG] Registering admin routes...');
  // ===== 8. ADMIN ROUTES (registered here after middleware) =====
  // GET /admin/stats - Dashboard stats
  app.get('/admin/stats', verifyJWT, verifyRole('admin'), asyncHandler(async (req, res) => {
    console.log('[ADMIN STATS] Route hit');
    const [totalUsers, pendingJobs, approvedJobs, totalApplications] = await Promise.all([
      db.collection(usersCol).countDocuments({ role: { $ne: 'admin' } }),
      db.collection(jobsCol).countDocuments({ status: 'pending' }),
      db.collection(jobsCol).countDocuments({ status: 'approved' }),
      db.collection(applicationsCol).countDocuments()
    ]);

    // Active subscriptions (non-free, non-expired)
    const activeSubscriptions = await db.collection(usersCol).countDocuments({
      role: { $ne: 'admin' },
      plan: { $ne: 'free' },
      planExpiresAt: { $gt: new Date() }
    });

    // Total revenue from paid payments
    const revenueResult = await db.collection(paymentsCol).aggregate([
      { $match: { status: 'paid' } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]).toArray();
    const totalRevenue = revenueResult[0]?.total || 0;

    res.json({
      totalUsers,
      pendingJobs,
      approvedJobs,
      totalApplications,
      activeSubscriptions,
      totalRevenue
    });
  }));

  // GET /admin/jobs - All jobs with filters
  app.get('/admin/jobs', verifyJWT, verifyRole('admin'), asyncHandler(async (req, res) => {
    const { status, search, page = 1, limit = 20 } = req.query;

    const query = {};
    if (status) query.status = status;
    if (search) {
      const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { title: { $regex: escapedSearch, $options: 'i' } },
        { 'company.name': { $regex: escapedSearch, $options: 'i' } }
      ];
    }

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const { skip } = paginate(query, pageNum, limitNum);

    const [items, total] = await Promise.all([
      db.collection(jobsCol).find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum).toArray(),
      db.collection(jobsCol).countDocuments(query)
    ]);

    // Get recruiter info for each job
    const recruiterIds = [...new Set(items.map(j => j.recruiterId.toString()))];
    const recruiters = await db.collection(usersCol).find({ _id: { $in: recruiterIds.map(id => toObjectId(id)) } }).toArray();
    const recruiterMap = new Map(recruiters.map(r => [r._id.toString(), { name: r.name, email: r.email, companyName: r.companyName }]));

    res.json({
      items: items.map(job => ({
        ...job,
        id: job._id.toString(),
        recruiterId: job.recruiterId.toString(),
        recruiter: recruiterMap.get(job.recruiterId.toString())
      })),
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum)
    });
  }));

  // GET /admin/jobs/:id - Full job details with recruiter info
  app.get('/admin/jobs/:id', verifyJWT, verifyRole('admin'), asyncHandler(async (req, res) => {
    const objectId = toObjectId(req.params.id);
    if (!objectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });

    const job = await db.collection(jobsCol).findOne({ _id: objectId });
    if (!job) return res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });

    const recruiter = await db.collection(usersCol).findOne({ _id: job.recruiterId });
    const applicantsCount = await db.collection(applicationsCol).countDocuments({ jobId: objectId });

    res.json({
      ...job,
      id: job._id.toString(),
      recruiterId: job.recruiterId.toString(),
      recruiter: recruiter ? { name: recruiter.name, email: recruiter.email, companyName: recruiter.companyName, plan: recruiter.plan } : null,
      applicantsCount
    });
  }));

  // PATCH /admin/jobs/:id - Approve or Reject job
  app.patch('/admin/jobs/:id', verifyJWT, verifyRole('admin'), asyncHandler(async (req, res) => {
    const objectId = toObjectId(req.params.id);
    if (!objectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });

    const { action, reason } = req.body;
    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Invalid action. Must be "approve" or "reject"', code: 'INVALID_ACTION' });
    }

    const job = await db.collection(jobsCol).findOne({ _id: objectId });
    if (!job) return res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });

    if (job.status !== 'pending') {
      return res.status(409).json({ error: 'Only pending jobs can be approved or rejected', code: 'INVALID_STATUS_TRANSITION' });
    }

    if (action === 'reject') {
      if (!reason?.trim()) {
        return res.status(400).json({ error: 'Rejection reason is required', code: 'MISSING_REASON' });
      }
      await db.collection(jobsCol).updateOne(
        { _id: objectId },
        { $set: { status: 'rejected', rejectReason: reason.trim(), reviewedBy: req.user._id, reviewedAt: new Date(), updatedAt: new Date() } }
      );
    } else if (action === 'approve') {
      await db.collection(jobsCol).updateOne(
        { _id: objectId },
        { $set: { status: 'approved', reviewedBy: req.user._id, reviewedAt: new Date(), updatedAt: new Date() } }
      );
    }

const updatedJob = await db.collection(jobsCol).findOne({ _id: objectId });
    res.json({
      ...updatedJob,
      id: updatedJob._id.toString(),
      recruiterId: updatedJob.recruiterId.toString()
    });
  }));

// DELETE /admin/jobs/:id - Delete any job
app.delete('/admin/jobs/:id', verifyJWT, verifyRole('admin'), asyncHandler(async (req, res) => {
  const objectId = toObjectId(req.params.id);
  if (!objectId) return res.status(400).json({ error: 'Invalid job ID', code: 'INVALID_ID' });

  const result = await db.collection(jobsCol).deleteOne({ _id: objectId });
  if (result.deletedCount === 0) return res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });

  // Also delete related applications
  await db.collection(applicationsCol).deleteMany({ jobId: objectId });
  // Also delete related saved jobs
  await db.collection(savedJobsCol).deleteMany({ jobId: objectId });

  res.json({ success: true, message: 'Job deleted successfully' });
}));

// GET /admin/users - User list with filters
  app.get('/admin/users', verifyJWT, verifyRole('admin'), asyncHandler(async (req, res) => {
    const { role, search, page = 1, limit = 20 } = req.query;

    const query = { role: { $ne: 'admin' } };
    if (role) query.role = role;
    if (search) {
      const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { name: { $regex: escapedSearch, $options: 'i' } },
        { email: { $regex: escapedSearch, $options: 'i' } }
      ];
    }

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const { skip } = paginate(query, pageNum, limitNum);

    const [items, total] = await Promise.all([
      db.collection(usersCol).find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum).toArray(),
      db.collection(usersCol).countDocuments(query)
    ]);

    res.json({
      items: items.map(user => ({
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        plan: user.plan,
        planExpiresAt: user.planExpiresAt,
        status: user.status,
        companyName: user.companyName,
        createdAt: user.createdAt
      })),
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum)
    });
  }));

  // PATCH /admin/users/:id - Block or Unblock user
  app.patch('/admin/users/:id', verifyJWT, verifyRole('admin'), asyncHandler(async (req, res) => {
    const objectId = toObjectId(req.params.id);
    if (!objectId) return res.status(400).json({ error: 'Invalid user ID', code: 'INVALID_ID' });

    const { action } = req.body;
    if (!['block', 'unblock'].includes(action)) {
      return res.status(400).json({ error: 'Invalid action. Must be "block" or "unblock"', code: 'INVALID_ACTION' });
    }

    // Prevent admin from blocking themselves
    if (req.user._id.toString() === objectId.toString()) {
      return res.status(403).json({ error: 'You cannot block yourself', code: 'CANNOT_BLOCK_SELF' });
    }

    const targetUser = await db.collection(usersCol).findOne({ _id: objectId });
    if (!targetUser) return res.status(404).json({ error: 'User not found', code: 'NOT_FOUND' });

    // Prevent blocking another admin
    if (targetUser.role === 'admin') {
      return res.status(403).json({ error: 'Cannot block admin users', code: 'CANNOT_BLOCK_ADMIN' });
    }

    const newStatus = action === 'block' ? 'blocked' : 'active';
    await db.collection(usersCol).updateOne(
      { _id: objectId },
      { $set: { status: newStatus, updatedAt: new Date() } }
    );

    res.json({ success: true, status: newStatus });
  }));

  // GET /admin/payments - Payments table with summary
  app.get('/admin/payments', verifyJWT, verifyRole('admin'), asyncHandler(async (req, res) => {
    const { page = 1, limit = 20 } = req.query;

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const query = {};
    const { skip } = paginate(query, pageNum, limitNum);

    const [items, total, summary] = await Promise.all([
      db.collection(paymentsCol).find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum).toArray(),
      db.collection(paymentsCol).countDocuments(query),
      db.collection(paymentsCol).aggregate([
        { $match: { status: 'paid' } },
        { $group: { _id: '$plan', count: { $sum: 1 }, revenue: { $sum: '$amount' } } },
        { $sort: { revenue: -1 } }
      ]).toArray()
    ]);

    // Get user info for each payment
    const userIds = [...new Set(items.map(p => p.userId.toString()))];
    const users = await db.collection(usersCol).find({ _id: { $in: userIds.map(id => toObjectId(id)) } }).toArray();
    const userMap = new Map(users.map(u => [u._id.toString(), { name: u.name, email: u.email }]));

    const totalRevenue = summary.reduce((sum, s) => sum + s.revenue, 0);

    res.json({
      items: items.map(payment => ({
        ...payment,
        id: payment._id.toString(),
        userId: payment.userId.toString(),
        user: userMap.get(payment.userId.toString())
      })),
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      summary: { totalRevenue, byPlan: summary }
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

  if (!process.env.VERCEL) {
    const server = app.listen(PORT, () => {
      console.log(`🚀 Server running on http://localhost:${PORT}`);
    });
  }
}

startServer();

export default app;