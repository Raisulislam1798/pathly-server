# PATHLY — AI Agent Rule File (rule.md)

> This file is the single source of truth for this project. Read the entire file before starting work. If something is not mentioned here, do not invent it yourself — take the simplest option and write it under "Assumptions" in your report.

---

## 0. Your Working Rules (Most Important)

1. **One phase at a time.** Stop after completing a phase, provide a report, and do not move to the next phase until the user says "next" or "next phase".
2. **Cycle for every phase:** `BUILD → TEST → DEBUG (if needed) → COMMIT → REPORT`. Never say "done" unless TEST passes.
3. **Scope guard:** Build only what is written in the current phase. Do not build future phase work ahead of time. Do not add features that are not in this file.
4. **Before writing code**, check the installed package versions (`npm ls <pkg>`) and read the official docs / README inside `node_modules` for that exact version. APIs for Better Auth, Next.js, DaisyUI, Express, and Stripe change across versions. **Do not guess APIs.**
5. **Make small edits.** Do not rewrite large files (especially `index.js`) from scratch; use `str_replace`/patch only on the necessary sections.
6. **When an error occurs**, read the full error message, find the root cause, and then fix it (see Debug Protocol §13). Do not make random changes based on guesses.
7. **Never hardcode secrets.** Keep all secrets in `.env`. Never commit `.env` (keep it in `.gitignore`). Maintain `.env.example`.
8. **Git:** Once each phase passes, commit: `phase-N: <short description>`. Keep separate repos in both folders (server and client).
9. **Language:** UI text must be in English (Figma-style), except where Bengali text is specifically required in this file. Code comments can be in English or simple Bengali — whichever is clearer.
10. **Ask the user questions only when** you are genuinely blocked (e.g., missing MongoDB URI). Make minor decisions yourself and mention them in the report.

### Phase Report Format (Provide this at the end of every phase)

```
## Phase N Report
- Built: (what was built, including file names)
- Tests run: (which tests, result ✅/❌)
- Bugs fixed: (what was broken, how it was fixed)
- Assumptions: (what you assumed on your own)
- How to run/verify (2-3 lines for the user)
- Commit: (hash/message)
- Ready for Phase N+1? yes/no
```

---

## 1. Project Overview

**Pathly** — a modern job portal (similar to Bdjobs / LinkedIn Jobs). Four panels:

| Panel | Who | What they do |
| - | - | - |
| Public | Anyone | Browse and search jobs without login. Login required to apply |
| Job Seeker | Candidate | Save jobs, Apply (with CV image), view own applications list, buy plans |
| Recruiter | Employer | Post jobs, view status, manage applicants, buy plans |
| Admin | Platform Admin | Approve/Reject jobs, block/unblock users, view payments |

This is a **test website**, but it must look and feel like a live, real job portal (which is why seed/fake data is included).

---

## 2. Prohibitions & Mandatory Decisions

| ❌ Do NOT do | ✅ DO |
| - | - |
| TypeScript (nowhere: no `.ts`, `.tsx`, `tsconfig`) | JavaScript only (`.js`/`.jsx`), `jsconfig.json` is allowed |
| Google/Social sign-in | Email + Password only |
| MVC, separate routes/controllers/models folders (on server) | **All APIs in a single `index.js`**, divided by section comments |
| Mongoose | MongoDB **native driver** (`db.collection("jobs")`) |
| Generating custom tokens with separate `jsonwebtoken` | Tokens from Better Auth's **JWT plugin**; use `jose` on server only to verify |
| Heavy file storage (Cloudinary, S3) | CV = small **image** (JPG/PNG/WEBP, ≤ ~2MB), stored in MongoDB as base64 data URI |
| Admin sign-up | Admin pre-created via seed; nobody can become admin via sign-up |
| Adding extra features/designs on your own | Only what is specified in this file |

---

## 3. Tech Stack

| Part | Usage |
| - | - |
| Client | Next.js (App Router, **JavaScript**) |
| CSS/UI | Tailwind CSS + **DaisyUI** (first choice); use HeroUI only if a component is unavailable in DaisyUI |
| Icons | React Icons (consistent set everywhere, e.g., `react-icons/lu` or `fi`) |
| Server | Express.js — **single `index.js`** |
| DB | MongoDB (Atlas), native driver |
| Auth | Better Auth (email+password) + JWT plugin |
| Payment | Stripe (test mode) |
| JWT verify (server) | `jose` (via JWKS) |

### Notes (Version-Related Risks)

* Better Auth is an ESM package → `"type": "module"` in server `package.json`, use `import` everywhere.
* Wildcard route syntax differs between Express versions (4 vs 5) (`/api/auth/*splat` vs `/api/auth/*`) — check the docs for the installed version.
* Better Auth handler must be mounted **before `express.json()`** (verify per docs).
* For DaisyUI v5 + Tailwind v4, theme definitions go in CSS (`@plugin "daisyui/theme"`), whereas older versions use `tailwind.config.js`. Check the installed version and use the right approach.

---

## 4. Folder Structure

### Server (`pathly-server/`)

```
pathly-server/
├─ index.js          ← Everything goes here (sections below)
├─ package.json      ← "type": "module"
├─ .env              ← (gitignored)
├─ .env.example
└─ .gitignore
```

Section comments in `index.js` (in this exact order, with these exact headers):

```js
// ===== 1. SETUP (imports, env, express, cors) =====
// ===== 2. DATABASE & HELPERS (mongo client, collections, indexes, utils) =====
// ===== 3. BETTER AUTH (auth config, jwt plugin, handler mount) =====
// ===== 4. MIDDLEWARE (verifyJWT, verifyRole, error handler) =====
// ===== 5. PUBLIC ROUTES (jobs, filters, plans) =====
// ===== 6. RECRUITER ROUTES =====
// ===== 7. JOB SEEKER ROUTES =====
// ===== 8. ADMIN ROUTES =====
// ===== 9. PLANS & STRIPE =====
// ===== 10. SEED DATA =====
// ===== 11. START SERVER =====
```

### Client (`pathly-client/`)

```
pathly-client/
├─ app/
│  ├─ layout.js, globals.css, page.js        (page.js → redirect("/jobs"))
│  ├─ (public)/
│  │  ├─ layout.js
│  │  ├─ jobs/page.js
│  │  ├─ jobs/[id]/page.js
│  │  ├─ pricing/page.js
│  │  ├─ checkout/[plan]/page.js
│  │  └─ payment-success/page.js
│  ├─ (auth)/
│  │  ├─ layout.js
│  │  ├─ login/page.js
│  │  └─ register/page.js
│  ├─ seeker/
│  │  ├─ layout.js
│  │  └─ {dashboard,saved-jobs,applications,billing,settings}/page.js
│  ├─ recruiter/
│  │  ├─ layout.js
│  │  └─ {dashboard,create-job,my-jobs,applicants,billing}/page.js
│  └─ admin/
│     ├─ layout.js
│     └─ {dashboard,jobs,users,payments}/page.js
├─ components/
│  ├─ layout/    (Navbar, Footer, DashboardShell, Sidebar, Topbar)
│  ├─ ui/        (StatCard, StatusBadge, EmptyState, Skeletons, UsageMeter, LimitModal, ConfirmModal, Pagination, ResponsiveTable, ImageUpload, ToastProvider)
│  ├─ jobs/      (JobCard, JobFilters, ApplyModal, SalaryText, SkillTags)
│  └─ auth/      (RoleGuard, RoleRadioCards)
├─ lib/          (auth-client.js, api.js, utils.js, constants.js)
├─ middleware.js (redirect from protected paths to /login only if session cookie is missing)
├─ .env.local / .env.example
└─ jsconfig.json
```

---

## 5. Roles, Flows & Limits

### Roles

`seeker` | `recruiter` | `admin`. Redirect after login based on role: seeker → `/seeker/dashboard`, recruiter → `/recruiter/dashboard`, admin → `/admin/dashboard`. One role cannot access another role's pages (client guard + server `verifyRole`).

### Job Approval Flow

```
Recruiter posts a job → status: pending
        ↓
Admin reviews
   ├─ Approve → status: approved → visible on public page
   └─ Reject (with reason) → status: rejected → hidden from public page, remains in recruiter & admin history
If Recruiter closes an approved job → status: closed (hidden from public list; Details page shows "Closed", Apply disabled); Reopen → approved
```

### Plans & Monthly Limits (calendar month, resets on the 1st of every month)

| Plan | Recruiter (job posts/month) | Job Seeker (applications/month) | Price (placeholder, USD) |
| - | - | - | - |
| Free | 2 | 3 | $0 |
| Basic | 5 | 6 | $9 |
| Pro | 10 | 12 | $19 |
| Ultra Pro | 20 | 24 | $39 |

* Exact plan names: **Basic, Pro, Ultra Pro** (Free is default).
* Usage is counted from DB: recruiter → all `jobs` with `createdAt` in the current month (regardless of status); seeker → `applications` in the current month. Do not use separate counters.
* Active plan means `plan != "free"` and `planExpiresAt > now`. Once expired, treat as Free.
* Purchased plans last **30 days** (one-time payment, no auto-renew). Buying a new plan resets the expiry to 30 days from purchase.
* Attempting an action after reaching the limit returns server `403` + `{ code: "LIMIT_REACHED", used, limit, plan }`; client opens `LimitModal`.

---

## 6. Data Models (MongoDB collections)

> Better Auth creates its own collections (`user`, `session`, `account`, `verification`, `jwks`). **Do not alter their core structure manually**; check what the installed version actually generates (id type: string vs ObjectId) first, then keep references in other collections using the same type.

**`user`** (Better Auth + additionalFields)
`name, email, role(seeker|recruiter|admin), companyName?, phone?, headline?, location?, skills[]?, resumeImage? (data URI), plan(free|basic|pro|ultra), planExpiresAt?, status(active|blocked), createdAt`
→ `role`, `plan`, `planExpiresAt`, `status` cannot be set directly from the client (enforce via input false / sign-up hook validation). Only `seeker`/`recruiter` roles are accepted at sign-up; reject if `admin` is sent.

**`jobs`**
`title, company{name, industry, website, about, size}, category(Design|Engineering|Product|Data|Marketing|Support), type(Full-time|Part-time|Contract|Internship), location, isRemote, salaryMin, salaryMax, currency("USD"), experience, description, responsibilities[], skills[], benefits[{icon,label}], deadline?, status(pending|approved|rejected|closed), rejectReason?, recruiterId, reviewedBy?, reviewedAt?, createdAt, updatedAt`

**`applications`**
`jobId, seekerId, recruiterId, fullName, email, phone, expectedSalary, portfolio?, coverLetter?, cvImage (data URI), status(applied|reviewing|interviewing|offered|rejected), createdAt, updatedAt`
→ unique index `(jobId, seekerId)` (prevent applying twice to the same job).

**`savedJobs`** — `seekerId, jobId, createdAt` → unique `(seekerId, jobId)`.

**`payments`** — `userId, plan, amount, currency, stripeSessionId (unique), mode(stripe|mock), status(paid|pending|failed), createdAt`.

Keep plans in code as a `PLANS` constant (name, price, limits) — no separate collection needed.

**Indexes** (in Section 2, at startup): `jobs.status+createdAt`, `jobs.recruiterId`, `title/company.name` for text/regex search, `applications.seekerId`, `applications.recruiterId`, `payments.createdAt`.

---

## 7. API Routes (All in `index.js`)

In the `Auth` column: 🌐 Public, 🔑 Any logged-in user, S/R/A = seeker/recruiter/admin.

### Better Auth (Handled automatically)

`/api/auth/sign-up/email`, `/api/auth/sign-in/email`, `/api/auth/sign-out`, `/api/auth/token` (JWT), `/api/auth/jwks`. **Do not build** separate `/register` or `/login` routes.

### Core / Public

| Method & Path | Auth | Purpose |
| - | - | - |
| GET `/` | 🌐 | `"Pathly API running"` |
| GET `/me` | 🔑 | Current user (role, plan, planExpiresAt, status, usage) |
| GET `/jobs` | 🌐 | `approved` only. Query: `search, remote(true), type, category, company, sort(recent\|salary), page, limit`. Response: `{ items, total, page, pages }` |
| GET `/jobs/filters` | 🌐 | categories, companies, types (with counts) |
| GET `/jobs/:id` | 🌐 | `approved` or `closed` job + `similar[]` (same category, max 3) |
| GET `/plans` | 🌐 | Basic/Pro/Ultra Pro + limits and prices |

### Recruiter (R)

| Method & Path | Purpose |
| - | - |
| POST `/recruiter/jobs` | Create job, status `pending`, check monthly limit |
| GET `/recruiter/jobs?status=` | All own jobs (with history) + `applicantsCount` |
| PATCH `/recruiter/jobs/:id` | body `{action:"close"\|"reopen"}` (approved↔closed only) |
| GET `/recruiter/stats` | Total Posts, Total Applicants, Active Jobs, Jobs Closed |
| GET `/recruiter/usage` | `{ used, limit, plan, resetsAt }` |
| GET `/recruiter/applicants?jobId=&status=&page=` | List of applicants |
| GET `/recruiter/applicants/:id` | Full details (CV image, cover letter) |
| PATCH `/recruiter/applications/:id` | `{status}` ∈ reviewing\|interviewing\|offered\|rejected (own jobs only) |

### Job Seeker (S)

| Method & Path | Purpose |
| - | - |
| POST `/applications` | Apply (form + `cvImage`), check limit, approved jobs only, no duplicates |
| GET `/seeker/applications?status=&search=&page=&limit=` | List of own applications |
| GET `/seeker/stats` | Saved Jobs, Applications Submitted, Interviews Scheduled, Offers Received, Success Rate |
| GET `/seeker/usage` | `{ used, limit, plan, resetsAt }` |
| GET `/seeker/activity` | Recent Activity (status update lines) |
| GET `/seeker/saved-jobs?filter=all\|recent\|oldest` | Saved jobs + `closingSoon` |
| POST `/seeker/saved-jobs/:jobId` | Save job |
| DELETE `/seeker/saved-jobs/:jobId` | Remove saved job |
| PATCH `/seeker/settings` | Profile (name, phone, headline, location, skills) and `resumeImage` |

### Plans & Payment

| Method & Path | Auth | Purpose |
| - | - | - |
| POST `/create-checkout-session` | S/R | body `{plan, currency}` → `{url}` (Stripe hosted checkout; mock URL if key is missing) |
| POST `/payment-success` | S/R | body `{sessionId}` → verify with Stripe (`payment_status==="paid"`), activate plan, record payment. **Idempotent** |
| GET `/my-subscription` | S/R | Current plan, expiry, usage |
| GET `/my-payments` | S/R | Own payment history |

### Admin (A)

| Method & Path | Purpose |
| - | - |
| GET `/admin/stats` | Total users, Pending jobs, Approved jobs, Total applications, Active subscriptions, Total revenue |
| GET `/admin/jobs?status=&search=&page=` | All jobs |
| GET `/admin/jobs/:id` | Full job details + recruiter info |
| PATCH `/admin/jobs/:id` | `{action:"approve"}` or `{action:"reject", reason}` (reason is mandatory on reject) |
| GET `/admin/users?role=&search=&page=` | User list |
| PATCH `/admin/users/:id` | `{action:"block"\|"unblock"}` (admin cannot block themselves or another admin) |
| GET `/admin/payments?page=` | Payments table + `summary{totalRevenue, byPlan[]}` |

### Response Conventions

* Success: `200/201` + JSON. Error: `{ error: "readable message", code?: "..." }` + appropriate status (400/401/403/404/409/500).
* `401` missing/invalid token, `403` wrong role, blocked account, or limit reached.
* Validate inputs on all POST/PATCH routes (empty/invalid fields → 400). Invalid ObjectId → 400.

---

## 8. Authentication Flow

1. **Sign-up (client):** Register form → `authClient.signUp.email({ name, email, password, role, companyName? })`. Validate role on server (reject admin), default `plan:"free"`, `status:"active"`.
2. **Sign-in:** `authClient.signIn.email(...)` → session cookie.
3. **JWT:** Client fetches JWT via `authClient.token()` → `lib/api.js` attaches `Authorization: Bearer <token>` on every API call; cache in memory, fetch a new token when close to expiry or on 401.
4. **Server `verifyJWT`:** Verify via `jose` + remote JWKS `${BETTER_AUTH_URL}/api/auth/jwks` → load user from DB by `sub` (**do not trust role from token; always fetch from DB**) → return 403 if `status==="blocked"` → attach `req.user`.
5. **`verifyRole(...roles)`:** Check against `req.user.role`.
6. **Dev/production note:** Locally (`localhost:3000` ↔ `localhost:5000`), cookies work directly. In production across separate domains, proxy `/api/auth/*` as same-origin using `next.config.js` rewrites or follow Better Auth's cross-domain configuration docs (Phase 9).

---

## 9. Payment Flow (Stripe)

```
Pricing → "Choose Plan" → if not logged in, /login (with return URL)
→ /checkout/[plan] (summary on left, Pay box + currency selector USD/BDT on right)
→ POST /create-checkout-session → Stripe hosted Checkout (redirect)
→ success_url = CLIENT_URL/payment-success?session_id={CHECKOUT_SESSION_ID}
→ client POST /payment-success {sessionId} → server verifies with Stripe
→ plan active (+30 days), recorded in payments → "UPGRADE SUCCESSFUL" page
cancel_url = CLIENT_URL/pricing
```

* If `STRIPE_SECRET_KEY` is missing, enable **MOCK mode** (only when `NODE_ENV !== "production"`): instead of creating a Stripe session, return `/payment-success?mock=1&plan=..` directly; `/payment-success` records a mock payment (`mode:"mock"`) and activates the plan. Log a clear warning on the server when running in MOCK mode.
* Stripe Product name: `Pathly <Plan> Plan` (e.g., "Pathly Pro Plan").
* BDT/USD: Include selector in UI; display converted price using `USD_TO_BDT = 120` (placeholder constant). Check whether Stripe supports BDT; if not, charge in USD and show BDT in UI for display only — note this in your report.
* If the same `session_id` hits `/payment-success` twice, do not create a duplicate payment record or extend expiry again (idempotent).
* Test card: `4242 4242 4242 4242`, any future expiry date, any CVC.

---

## 10. UI/UX Specifications

### 10.1 Design System

**Look:** Dark theme, clean, modern SaaS dashboard. No Figma file is provided — this spec is the design.

| Token | Value |
| - | - |
| Background | `#0B0D14` |
| Surface/Card | `#12151F` |
| Surface-2 (hover, input) | `#181C29` |
| Border | `rgba(255,255,255,0.08)` |
| Text primary / muted | `#E8EAF2` / `#9AA3B8` |
| Primary | `#7C5CFF` (hover `#6A49F0`) |
| Success (Approved/Offered) | `#22C55E` |
| Warning (Pending/Reviewing) | `#F5B83D` |
| Info (Applied/Interviewing) | `#3B82F6` |
| Error (Rejected) | `#EF4444` |
| Fonts | Body: Inter, Heading: Manrope (`next/font/google`) |
| Radius | Cards `rounded-xl`, buttons/inputs `rounded-lg` |
| Shadow | Subtle (`shadow-sm`/custom soft), thin borders primary |
| Icons | React Icons, consistent icon set and stroke style |

Define a custom DaisyUI theme named **`pathly`** (dark, mapping the colors above) and set `<html data-theme="pathly">`.

**Status → badge color (centralized in `StatusBadge` component):**
Approved/Offered = green · Pending/Reviewing = yellow · Applied/Interviewing = blue · Rejected = red · Closed = gray.

### 10.2 Mandatory Across All Pages

* **Loading:** Skeletons (card/table-row shaped), not spinners.
* **Empty state:** Icon + message + action button (e.g., "No applications yet" + "Browse Jobs").
* **Error/Success:** DaisyUI toast (success = green, error = red). Include a retry button on network errors.
* **Responsive:** On mobile, sidebar → hamburger drawer; tables → card lists (`ResponsiveTable`); Browse Jobs filters → drawer behind a "Filters" button.
* **Limit modal:** "Monthly limit reached (3/3)" + "Upgrade Plan" button (→ `/pricing`).
* **Usage meter:** Progress bar ("2/3 applications used this month"), warning color at 80%+, error color at 100%.
* **Minimum accessibility:** Labels on form inputs, focus rings, `aria-label` on icon buttons, text labels alongside color indicators.
* **Form validation:** Inline error messages, disable button + show loading state during submission.
* Format all dates in "2 days ago" style + full date on hover. Format salary as `$90k – $130k / yr`.

### 10.3 Layouts

* **Public:** Top `Navbar` (logo **Pathly**, Browse Jobs, Pricing, Sign In, Get Started; when logged in, Dashboard + avatar dropdown), bottom `Footer`.
* **Dashboard (seeker/recruiter/admin):** Fixed left `Sidebar` (role-specific menu, primary highlight on active item), top `Topbar` (search box, notification icon → recent activity dropdown, avatar + dropdown: Settings/Logout), centered main content (`max-w-7xl`).

### 10.4 Public Pages

**Browse Jobs (`/jobs`)**

* Top hero search: Large input "Search by job title, keywords…" + **Search Jobs** button.
* Left filter sidebar: **Remote** toggle, **Job Type** (Full-time, Part-time, Contract, Internship), **Category**, **Company**, **Reset filters**.
* Right side: "Found **N** Professional Jobs" (N is the real count, not hardcoded) + sort dropdown (Most Recent / Highest Salary).
* **JobCard:** Company letter-logo (colored circle), job title, company name, location, Remote badge, type badge, salary range, skill tags (max 3–4), "2 days ago", **Easy Apply** button, bookmark icon (save/unsave; redirects to login if clicked while logged out).
* Pagination at the bottom. Sync filters/search/sort with URL query params (persists on refresh), debounce search input.

**Job Details (`/jobs/[id]`)**

* Header: Logo, job title, company, **Verified Employer** badge, **Apply Now**, Save.
* 4 info boxes: Salary Range, Job Type, Location/Remote, Experience.
* Main body: Job Description, Responsibilities (bullets), Required Skills (tags), Benefits (with icons).
* Right sidebar: Company Overview, Industry, Website, **Similar Jobs**.
* **Apply Now:** If logged out → `/login?next=/jobs/[id]`; if seeker → open ApplyModal; if recruiter/admin → button disabled + tooltip. If job is `closed` → button disabled + "Job closed by employer".

**Pricing (`/pricing`)**

* Top toggle: **Job Seeker / Recruiter** (updates limit numbers). 3 cards side by side: Basic, Pro (**Most Popular** badge + primary border), Ultra Pro. Each shows price, limit, feature list, **Choose Plan**. Current plan shows disabled "Current Plan".

**Checkout (`/checkout/[plan]`)**

* Left: Order Summary (plan, price, included limits, 30-day duration). Right: Payment box with currency selector (USD/BDT), "Pay with Stripe" button, and "Secured · Powered by Stripe" below.

**Payment Success (`/payment-success`)**

* Centered green checkmark card, "UPGRADE SUCCESSFUL", "Welcome to Pathly <Plan>", updated limits shown, **Go to Dashboard** button. Show skeleton while verifying; show error state + Retry/Contact if verification fails.

### 10.5 Auth Pages (Custom Design)

* **Split layout:** Left brand panel (Pathly logo, tagline "Find your path. Build your career.", brief stats/quote; purple gradient glow), right form panel. On mobile, show form only.
* **Register:** Top **radio cards** — "I'm looking for a job" (Job Seeker) / "I want to hire" (Recruiter); selected card has primary border + checkmark. Followed by Full Name, Email, Password (show/hide icon, min 8 characters), plus **Company Name** if recruiter is selected. Button "Create account"; below: "Already have an account? Sign in".
* **Login:** Email, Password, "Sign in", below: "Don't have an account? Register". **No Google button.**
* After login, redirect to `next` query if present, otherwise to role-default dashboard. Show a clear message if the user is blocked.
* For demo convenience, include a small "Demo accounts" dropdown/card at the bottom of the Login page (fills email & password on click) — dev/test mode only.

### 10.6 Job Seeker Panel

Sidebar: **Dashboard · Saved Jobs · My Applications · Billing & Subscription · Settings**

* **Dashboard:** 4 StatCards (Saved Jobs, Applications Submitted, Interviews Scheduled, Offers Received); **Usage Meter** ("2/3 applications used this month · resets Dec 1"); **Recent Activity** (e.g., "Your application for Senior Product Designer is now Under Review") + "View All Activity".
* **Saved Jobs:** Top "Total Saved" and "Closing Soon" counts; tabs (All Saved / Recently Saved / Oldest Saved); cards show saved time, deadline badge ("Closes in 3 days"), Apply, Remove; closed jobs show "Job closed by employer" + Apply disabled; "Load More" at bottom.
* **My Applications:** Top stats (Total Applied, Interviews, Offers, Success Rate); table: Job Title, Company, Type, Date Applied, Status badge; status filter, search, pagination ("Showing 1–5 of 24"); clicking a row opens details drawer/modal. Top line: "You have applied to **N** jobs".
* **Billing & Subscription:** Left Current Plan card (name, expiry date, current month usage), right upgrade options (Basic/Pro/Ultra Pro), bottom Payment History table.
* **Settings:** Profile (Name, Phone, Headline, Location, Skills tag-input) + **Resume Upload Zone** (drag-drop, image preview, Replace/Remove; JPG/PNG/WEBP ≤ 2MB, error toast if exceeded).
* **ApplyModal:** Full Name, Email (pre-filled), Phone, Expected Salary, Portfolio Link, Cover Letter, CV image upload (with preview; pre-filled if CV exists in Settings). On submit: green toast + update My Applications. Show LimitModal if limit is reached.

### 10.7 Recruiter Panel

Sidebar: **Dashboard · Create Job Post · My Jobs · Applicants · Billing**

* **Dashboard:** "Welcome back, [Name]"; 4 StatCards (Total Job Posts, Total Applicants, Active Jobs, Jobs Closed); left (2/3) **Recent Applications** table (Candidate, Job, Date Applied, Status); right (1/3) Usage Meter + Pending jobs list; floating **Create Job Post** button in corner.
* **Create Job Post:** 3-step form (stepper): (1) Basic Info — Title, Category, Type, Location, Remote toggle, Salary Min/Max, Experience, Deadline; (2) Details — Description, Responsibilities (multi-line), Skills (tags), Benefits; (3) Company Info — Company name (pre-filled from profile), Industry, Website, About, Size. Final Review → Submit. On success: "Sent to admin for approval". Show LimitModal if limit is reached.
* **My Jobs:** Tabs **All / Pending / Approved / Rejected**; each row shows applicant count; Rejected shows red badge + rejection reason; Approved shows **Close/Reopen** (confirm modal).
* **Applicants:** Table with job filter and status filter; clicking a row opens details (CV image viewer, cover letter, portfolio link); **status dropdown** (Reviewing, Interviewing, Offered, Rejected).
* **Billing:** Same as seeker, with recruiter limits.

### 10.8 Admin Panel

Sidebar: **Dashboard · Manage Jobs · Manage Users · Payments & Subscriptions**

* **Dashboard Overview:** StatCards (Total Users, Pending Jobs, Approved Jobs, Total Applications, Active Subscriptions, Total Revenue); below: **Pending Jobs** quick list (with direct Approve/Reject buttons).
* **Manage Jobs:** Left job list (status tabs + search), right full details of selected job + recruiter info; bottom green **Approve** and red **Reject** (Reject opens modal requiring a reason). Rejected jobs remain in list (history). On mobile, separate list → detail screens.
* **Manage Users:** Table (Name, Email, Role badge, Plan, Joined, Status); tabs (All / Job Seeker / Recruiter); **Block/Unblock** (confirm modal); hide block button for admin accounts.
* **Payments & Subscriptions:** Top Total Revenue and plan-wise sales summary (cards); bottom table (User, Plan, Amount, Date, Status, Mode).

---

## 11. Seed (Fake) Data Specification

**Goal:** The site must look like a live, active portal right away. On first startup, the server seeds automatically if collections are empty (idempotent; wipe and re-seed if `SEED=reset` env is set). Seed users via Better Auth's `auth.api.signUpEmail` (so password hashes are valid), then update role/plan/status in DB. Create Admin via this exact flow.

**Login Accounts (all passwords follow the pattern below):**

| Role | Email | Password | Plan / Note |
| - | - | - | - |
| Admin | `admin@pathly.com` | `Admin@123` | — |
| Recruiter | `alex@techflow.com` (Alex Morgan, TechFlow Systems) | `Recruiter@123` | Pro |
| Recruiter | `sara@fingrid.com` (Sara Khan, FinGrid Solutions) | `Recruiter@123` | Basic |
| Recruiter | `nina@cloudscale.ai` (Nina Patel, CloudScale AI) | `Recruiter@123` | Ultra Pro |
| Recruiter | `david@healthai.com` (David Lee, HealthAI Corp) | `Recruiter@123` | **Free — 2 jobs posted this month (limit demo)** |
| Seeker | `julianne@example.com` (Julianne Moore) | `Seeker@123` | Pro |
| Seeker | `robert@example.com` (Robert Downey) | `Seeker@123` | Basic |
| Seeker | `emma@example.com` (Emma Stone) | `Seeker@123` | **Free — 3 applications this month (limit demo)** |
| Seeker | `chris@example.com` (Chris Pratt) | `Seeker@123` | Ultra Pro |

Set `planExpiresAt` for paid-plan users to a future date (e.g., +15 days).

**16 Jobs:**

| # | Title | Company (recruiter) | Category | Type | Remote | Salary (USD/yr) | Status |
| - | - | - | - | - | - | - | - |
| 1 | Senior Product Designer | TechFlow Systems (Alex) | Design | Full-time | ✅ | 90k–130k | approved |
| 2 | Full Stack Engineer (Next.js) | TechFlow Systems (Alex) | Engineering | Full-time | ✅ | 85k–120k | approved |
| 3 | Data Analyst | FinGrid Solutions (Sara) | Data | Full-time | ❌ Dhaka | 55k–80k | approved |
| 4 | Backend Engineer (Node.js) | FinGrid Solutions (Sara) | Engineering | Full-time | ❌ London | 95k–135k | approved |
| 5 | Machine Learning Engineer | CloudScale AI (Nina) | Data | Full-time | ✅ | 120k–170k | approved |
| 6 | DevOps Engineer | CloudScale AI (Nina) | Engineering | Contract | ✅ | 80k–110k | approved |
| 7 | Clinical Data Scientist | HealthAI Corp (David) | Data | Full-time | ❌ Boston | 100k–140k | approved |
| 8 | Product Manager | HealthAI Corp (David) | Product | Full-time | ✅ | 105k–145k | approved |
| 9 | UI/UX Design Intern | TechFlow Systems (Alex) | Design | Internship | ❌ Dhaka | 6k–9k | approved |
| 10 | Digital Marketing Manager | FinGrid Solutions (Sara) | Marketing | Part-time | ✅ | 30k–45k | approved |
| 11 | Customer Support Specialist | CloudScale AI (Nina) | Support | Full-time | ❌ Dhaka | 20k–30k | **closed** |
| 12 | Content Strategist | TechFlow Systems (Alex) | Marketing | Contract | ✅ | 45k–65k | **pending** |
| 13 | Frontend Developer (React) | FinGrid Solutions (Sara) | Engineering | Full-time | ✅ | 75k–105k | **pending** |
| 14 | Data Engineer | CloudScale AI (Nina) | Data | Full-time | ✅ | 100k–140k | **pending** |
| 15 | Work From Home — Earn Big Fast | FinGrid Solutions (Sara) | Marketing | Part-time | ✅ | 5k–200k | **rejected** — reason: "Misleading salary claims; please provide realistic compensation and clear responsibilities." |
| 16 | Senior Engineer | TechFlow Systems (Alex) | Engineering | Full-time | ✅ | — | **rejected** — reason: "Description too vague. Add responsibilities, required skills and salary range." |

Each job must have a realistic description (2–3 paragraphs), 4–6 responsibilities, 4–6 skills, 3–5 benefits (icon keys: health, flexible, equity, learning, remote, pto), and company about/industry/website. Spread `createdAt` across the past 30 days (keep jobs for current-month limit demo users **within the current month**).

**Applications (12):** Applied ×3, Reviewing ×3, Interviewing ×2, Offered ×2, Rejected ×2; distributed across various seekers and approved jobs. All 3 of Emma Stone's applications must fall **within the current calendar month** (start of month + a few hours, never in the future). CV = small placeholder image (data URI, a few KB).

**Saved Jobs:** 2–3 per seeker (include closed job #11 in one seeker's list, and an upcoming deadline job in another's).

**Payments (~7):** Julianne (Pro), Robert (Basic), Chris (Ultra Pro), Alex (Pro), Sara (Basic), Nina (Ultra Pro) — `paid`, `mode:"mock"`, dated across the past few months; plus 1 `failed` (demo). This populates the Admin Payments page and revenue metrics.

---

## 12. Phase-by-Phase Execution Plan

**Remember:** In every phase, follow **BUILD → TEST → DEBUG → COMMIT → REPORT**, then stop.

---

### Phase 0 — Setup & Verification

**Goal:** Verify tooling, set up project folders and Git repositories.

**Prerequisite (completed by user beforehand):** MongoDB Atlas cluster + connection string; Stripe test secret key (`sk_test_...`, mock mode works if omitted).

**🔨 BUILD**

1. Check `node -v` (≥ 20 LTS), `npm -v`, `git --version`.
2. Folders: `pathly-server/` and `pathly-client/`; run `git init` in both, add `.gitignore` (`node_modules`, `.env*`, `.next`).
3. `pathly-server`: `npm init -y`, add `"type":"module"` and scripts (`dev: nodemon index.js`, `start: node index.js`) to `package.json`; install: `express cors dotenv mongodb better-auth stripe jose` + dev: `nodemon`. Log installed versions in your report.
4. `pathly-client`: `npx create-next-app@latest` (JavaScript, App Router, Tailwind, ESLint, **TypeScript = No**, no `src/` directory; import alias `@/*`). Install: `daisyui react-icons`.
5. Create `.env.example`:
   * server: `PORT=5000, MONGODB_URI=, DB_NAME=pathly, BETTER_AUTH_SECRET=, BETTER_AUTH_URL=http://localhost:5000, CLIENT_URL=http://localhost:3000, STRIPE_SECRET_KEY=`
   * client: `NEXT_PUBLIC_API_URL=http://localhost:5000`
6. Place this `rule.md` file in both repos (or at least in root).

**🧪 TEST**

* [ ] `cd pathly-server && node -e "import('express').then(()=>console.log('ok'))"` → `ok`
* [ ] `cd pathly-client && npm run build` → succeeds (on default page)
* [ ] `git status` clean in both repos; `.env` is ignored (`git check-ignore .env`)
* [ ] No `.ts/.tsx/tsconfig.json` files anywhere (`find . -name "*.ts*" -not -path "*/node_modules/*"`)

**🐞 DEBUG:** Install fails → check Node version, network, `npm cache`. Peer-dependency errors → use `--legacy-peer-deps` as a last resort and note why in the report.

**✅ COMMIT:** `phase-0: project scaffolding` (in both repos).

---

### Phase 1 — Server Foundation (Express + MongoDB)

**Goal:** `index.js` running, MongoDB connected, 11-section structure, health route. **No feature routes yet.**

**🔨 BUILD**

1. Add the exact 11 section comments from §4 to `index.js`.
2. Setup: dotenv, express, cors (`origin: CLIENT_URL`, `credentials: true`), `express.json({ limit: "5mb" })` (for base64 images; Better Auth handler will be mounted before this in Phase 2).
3. DB: Connect `MongoClient`, `db = client.db(DB_NAME)`; define collection constants (`jobsCol`, `applicationsCol`, `savedJobsCol`, `paymentsCol`, `usersCol = db.collection("user")`); create indexes (§6).
4. Helpers: `asyncHandler`, `toObjectId(id)` (return 400 if invalid), `startOfMonth()/endOfMonth()`, `paginate(query)`.
5. Route: `GET /` → `"Pathly API running"`.
6. Global error handler (JSON `{error}`), 404 handler.
7. Startup: On successful connection log `MongoDB connected` and `Server on :5000`; on failure log clear error and `process.exit(1)`.
8. Define `PLANS` constant (per §5 table) in Section 9 or 2 (used later).

**🧪 TEST**

* [ ] `npm run dev` → logs "MongoDB connected"
* [ ] `curl -i localhost:5000/` → `200` and `Pathly API running`
* [ ] `curl -i localhost:5000/nope` → `404` JSON
* [ ] Running with an invalid `MONGODB_URI` produces a clear error (revert afterwards)
* [ ] Indexes created in MongoDB Atlas (verify via log or shell)

**🐞 DEBUG:** `MongoServerSelectionError` → allow IP in Atlas Network Access, URL-encode special characters in URI password. `ERR_MODULE_NOT_FOUND` → check `"type":"module"` and `.js` extensions on imports. If CORS errors appear later from client, verify origin/credentials.

**✅ COMMIT:** `phase-1: express + mongodb foundation`

---

### Phase 2 — Authentication (Server)

**Goal:** Better Auth (email+password) + role + JWT + middleware + `/me`.

**🔨 BUILD**

1. Better Auth config (Section 3): MongoDB adapter, `emailAndPassword: { enabled: true, minPasswordLength: 8 }`, `secret`, `baseURL`, `trustedOrigins: [CLIENT_URL]`, **jwt plugin**.
2. `user.additionalFields`: `role` (default `seeker`), `companyName`, `plan` (default `free`), `planExpiresAt`, `status` (default `active`), `phone`, `headline`, `location`, `skills`, `resumeImage`. `role/plan/planExpiresAt/status` are **not client-inputtable**.
3. Sign-up protection: allow only `seeker|recruiter` roles — return 400 if `admin` or anything else is sent (using Better Auth hooks/`databaseHooks.user.create.before`, per installed version docs). Require `companyName` when role is `recruiter`.
4. Mount handler: `/api/auth/*` → Better Auth node handler (using syntax for installed Express version, **before** `express.json()`).
5. `verifyJWT` (Section 4): Bearer token → verify via `jose` + remote JWKS → load user from DB → return 403 if `blocked` → attach `req.user`.
6. `verifyRole(...roles)` middleware.
7. `GET /me` (`verifyJWT`): `{ id, name, email, role, plan (effective: free if expired), planExpiresAt, status, companyName, ... }`.
8. Helpers: `getEffectivePlan(user)` and `getLimit(role, plan)` (§5).

**🧪 TEST (curl/Thunder Client)**

* [ ] Sign-up seeker: `POST /api/auth/sign-up/email` → 200
* [ ] Sign-up `role:"admin"` → **reject (4xx)**
* [ ] Recruiter sign-up without `companyName` → 400
* [ ] Sign-in → session cookie
* [ ] Fetch token (`/api/auth/token`, with cookies) → JWT
* [ ] `GET /me` with token → user info, `role:"seeker"`
* [ ] `GET /me` without token → **401**; invalid token → **401**
* [ ] Set user `status:"blocked"` in DB and call `/me` → **403** (revert afterwards)
* [ ] Verify `/api/auth/jwks` response

**🐞 DEBUG:** Better Auth API mismatch → check `node_modules/better-auth` docs/changelog, do not guess. JWT verification fails → check `iss/aud`, JWKS URL (`BETTER_AUTH_URL`), and clock skew. `additionalFields` not saving → check field config and adapter collection name. DB `_id` type mismatch (string/ObjectId) → settle it once in Phase 2 and keep it uniform everywhere per Section 6 notes.

**✅ COMMIT:** `phase-2: better-auth, jwt, role middleware, /me`

---

### Phase 3 — Client Foundation (Next.js)

**Goal:** Theme, layouts, auth client, Login/Register, route protection.

**🔨 BUILD**

1. DaisyUI theme `pathly` + Tailwind color/font tokens (§10.1); Inter and Manrope via `next/font`; `globals.css` (scrollbar, focus ring, skeleton shimmer).
2. `lib/auth-client.js`: `createAuthClient({ baseURL: NEXT_PUBLIC_API_URL, plugins: [jwtClient(), inferAdditionalFields(...)] })` (per version).
3. `lib/api.js`: `apiFetch(path, {method, body})` — fetch/cache token, attach Bearer header, refresh-and-retry once on 401, standardize errors (`{status, message, code}`), distinctly detect 403 `LIMIT_REACHED`.
4. Components: `Navbar`, `Footer`, `DashboardShell` (`Sidebar` + `Topbar`; role-based menus), `ToastProvider`, `StatusBadge`, `StatCard`, `EmptyState`, skeleton set, `RoleGuard`.
5. Pages: `/login`, `/register` (exact §10.5 spec; radio cards; Company Name for recruiter). Redirect `/` → `/jobs`. Placeholder `/jobs` ("Coming in Phase 4").
6. After login, fetch role from `/me` → redirect to matching dashboard; support `next` query param. Ensure logout works.
7. `RoleGuard` + `middleware.js`: unauthenticated `/seeker|/recruiter|/admin` → `/login?next=`; wrong role → redirect to own dashboard (or 403 page).
8. Empty dashboard pages for all three roles (shell + "Welcome") to verify redirects.
9. Set page tab titles, metadata, and logo to **Pathly**.

**🧪 TEST**

* [ ] `npm run build` succeeds, no console errors
* [ ] Register (seeker) → succeeds → `/seeker/dashboard`
* [ ] Register (recruiter, with Company) → `/recruiter/dashboard`
* [ ] Visiting `/recruiter/dashboard` as seeker is blocked
* [ ] Logging out and visiting `/seeker/dashboard` redirects to `/login?next=...`
* [ ] Wrong password shows error toast; password under 8 chars shows inline error
* [ ] Mobile (~375px) view collapses Sidebar into drawer; Login/Register render cleanly
* [ ] Dark theme and fonts load properly (capture screenshot if browser tools are available)

**🐞 DEBUG:** Cookie not set → check `credentials`/CORS/`trustedOrigins`, `baseURL`. `authClient.token` missing → verify `jwtClient` plugin registration. Hydration mismatch → move client-only state into `useEffect`. DaisyUI styles missing → verify plugin registration for installed version.

**✅ COMMIT:** `phase-3: client foundation, theme, auth pages, guards`

---

### Phase 4 — Public Pages + Seed Data

**Goal:** Job APIs (search/filters), full seed data, Browse Jobs and Job Details pages.

**🔨 BUILD**

1. **Seed (Section 10)** — complete dataset per §11: users (via Better Auth), 16 jobs, 12 applications, saved jobs, payments. Idempotent; support `SEED=reset`. Print account list in logs after seeding.
2. `GET /jobs` (approved only): `search` (title/company/skills, case-insensitive), `remote`, `type`, `category`, `company`, `sort`, `page/limit`; `GET /jobs/filters`; `GET /jobs/:id` (approved/closed) + `similar`. Return 404 if missing.
3. Client: `JobCard`, `JobFilters` (sidebar + mobile drawer), `Pagination`, `SalaryText`, `SkillTags`.
4. `/jobs` (§10.4): search, filters, sort, pagination, URL query sync, "Found N", skeletons, empty state ("No jobs match your filters" + Reset).
5. `/jobs/[id]`: all sections, Similar Jobs, Apply Now logic (if logged out → `/login?next=`; in this phase, seeker's Apply button shows a "coming soon" toast), closed state, 404 state.
6. Keep bookmark button in UI in this phase, wired up in Phase 7 (for now, redirect to login if logged out, "coming soon" if logged in).

**🧪 TEST**

* [ ] Server seeds on first start; does not duplicate on second start
* [ ] `curl "localhost:5000/jobs"` → returns only the 10 approved jobs (no pending/rejected/closed); `total:10`
* [ ] `?remote=true`, `?type=Contract`, `?category=Data`, `?company=CloudScale AI`, `?search=engineer`, `?sort=salary` each return accurate results
* [ ] `/jobs/<pending-id>` → 404; `/jobs/<closed-id>` → 200 with `status:"closed"`
* [ ] `/jobs` opens without login; filtering updates list, "Found N", and URL
* [ ] Clicking a card opens Details; shows Similar Jobs; closed jobs have Apply disabled
* [ ] All 9 seeded demo accounts can log in and route to their proper dashboards
* [ ] `npm run build` succeeds; filter drawer works on mobile

**🐞 DEBUG:** Seeded user login fails → verify seed used Better Auth's `signUpEmail` and updated role on the right collection. Escape regex special characters in search. `ObjectId` vs string mismatch → follow Phase 2 decision. Seeded dates in the future → calculate relative to `Date.now()`.

**✅ COMMIT:** `phase-4: public jobs api, seed data, browse & details pages`

---

### Phase 5 — Recruiter Panel

**Goal:** Job posting (pending), job list, statuses, monthly limits, Close/Reopen.

**🔨 BUILD**

1. Server (Section 6, all `verifyJWT + verifyRole("recruiter")`): `POST /recruiter/jobs`, `GET /recruiter/jobs`, `PATCH /recruiter/jobs/:id`, `GET /recruiter/stats`, `GET /recruiter/usage`. (Applicants routes in Phase 7.)
2. `POST /recruiter/jobs`: validate inputs (title, category/type enums, salaryMin ≤ salaryMax, description, etc.); if current month count ≥ limit, return `403 LIMIT_REACHED`; on success set `status:"pending"`, `recruiterId = req.user.id`.
3. Client: `/recruiter/dashboard` (Welcome, StatCards, Recent Applications placeholder/empty state, Usage Meter, Pending list, floating button), `/recruiter/create-job` (3-step stepper form, Review step), `/recruiter/my-jobs` (tabs, rows, applicant counts, reject reason, Close/Reopen + confirm), `/recruiter/billing` (Current Plan + usage card only; checkout in Phase 8).
4. Wire `LimitModal` and `UsageMeter` components to live data.

**🧪 TEST**

* [ ] Log in as `alex@techflow.com` → Dashboard shows real counts from seeded data
* [ ] Post a new job → appears as **Pending** in My Jobs; **absent** from public `GET /jobs`
* [ ] Validation: empty title / min>max → 400 and inline error
* [ ] Posting a new job as `david@healthai.com` (Free, 2/2) triggers **LimitModal** (`LIMIT_REACHED`, 2/2)
* [ ] My Jobs: Rejected jobs show red badge and reason (seeded #15, #16 for Sara/Alex)
* [ ] Closing an approved job hides it from public `GET /jobs`; reopening restores it
* [ ] Recruiter trying to PATCH another recruiter's job returns 403/404
* [ ] Accessing `/recruiter/*` with a seeker token returns 403
* [ ] `npm run build` succeeds; forms/tables work on mobile

**🐞 DEBUG:** Wrong limit calculation → check `createdAt` range (`startOfMonth`) and timezone. Form state lost between steps → keep in a single state object. Distinguish `LIMIT_REACHED` from generic 403 via `code` field.

**✅ COMMIT:** `phase-5: recruiter panel and monthly post limits`

---

### Phase 6 — Admin Panel

**Goal:** Job review (Approve/Reject), user management, stats. **Core end-to-end approval flow tested here.**

**🔨 BUILD**

1. Server (`verifyRole("admin")`): `GET /admin/stats`, `GET /admin/jobs`, `GET /admin/jobs/:id`, `PATCH /admin/jobs/:id` (approve | reject+reason), `GET /admin/users`, `PATCH /admin/users/:id` (block/unblock; never on admins), `GET /admin/payments` (build route now so stats revenue is accurate, even though payment UI is Phase 8).
2. approve → `status:"approved"`, `reviewedBy/At`; reject → reason mandatory, `status:"rejected"`. Action valid only on `pending` jobs (otherwise 409).
3. Client: `/admin/dashboard` (StatCards + Pending quick list + inline Approve/Reject), `/admin/jobs` (left list + right detail, Reject modal), `/admin/users` (tabs, table, Block/Unblock confirm).
4. Show a clear "Your account has been blocked" message when a blocked user attempts login or API calls.

**🧪 TEST**

* [ ] Log in as `admin@pathly.com` → Dashboard counts match seeded data (Pending = 3, Approved = 10, etc.)
* [ ] **Core flow:** recruiter posts new job → admin Approves → job **appears** on public `/jobs`
* [ ] Reject another job (with reason) → **hidden** from public, shows Rejected + reason in recruiter's My Jobs, remains in admin list
* [ ] Reject cannot be submitted without a reason
* [ ] Approving the same job a second time returns 409
* [ ] Blocking a user causes their API calls to fail with 403 and shows blocked message on login; unblocking restores access
* [ ] Admin cannot block themselves
* [ ] Accessing `/admin/*` with recruiter/seeker token returns 403
* [ ] `npm run build` succeeds

**🐞 DEBUG:** Approved job missing on public page → check `status` string and Next fetch caching (`cache:"no-store"`). Block not taking effect → verify `verifyJWT` reads `status` fresh from DB on every request.

**✅ COMMIT:** `phase-6: admin panel, job approval flow, user management`

---

### Phase 7 — Job Seeker Panel + Applicant Management

**Goal:** Apply (with CV image), My Applications, Saved Jobs, Settings, and recruiter's Applicants management.

**🔨 BUILD**

1. Server: `POST /applications` (S) — validate inputs; verify job is `approved`; prevent duplicates (409 `ALREADY_APPLIED`); if current month count ≥ limit → `403 LIMIT_REACHED`; validate `cvImage` is a png/jpeg/webp data URI ≤ ~2MB (413/400 if exceeded); pull `recruiterId` from job. Build `GET /seeker/applications`, `/seeker/stats`, `/seeker/usage`, `/seeker/activity`, saved-jobs (GET/POST/DELETE), `PATCH /seeker/settings`.
2. Server (R): `GET /recruiter/applicants`, `GET /recruiter/applicants/:id`, `PATCH /recruiter/applications/:id` (own jobs only; valid status enum). Wire Recruiter dashboard Recent Applications to real data.
3. Client — seeker: `/seeker/dashboard`, `/seeker/saved-jobs`, `/seeker/applications`, `/seeker/settings`, `ApplyModal`, `ImageUpload` (drag-drop, preview, size/type validation, base64 conversion). `/seeker/billing` (usage and current plan; checkout in Phase 8).
4. Wire bookmark buttons on JobCard and Details (optimistic UI).
5. Client — recruiter: `/recruiter/applicants` (table, filters, details drawer, CV image viewer, status dropdown).
6. Display "You have applied to N jobs" line on My Applications.

**🧪 TEST**

* [ ] Log in as `julianne@example.com` → Dashboard shows seeded stats and Recent Activity
* [ ] Apply to an approved job (with CV image) → success toast; appears in My Applications and recruiter's Applicants
* [ ] Applying again to the same job → "Already applied" message
* [ ] Applying as `emma@example.com` (Free, 3/3) triggers **LimitModal**
* [ ] Uploading an image > 2MB or a PDF shows a clear error
* [ ] Applying to closed/pending jobs returns server 400/403/404
* [ ] Save/Unsave works; Saved Jobs displays "Job closed by employer" and disables Apply on closed jobs
* [ ] When recruiter updates status (Reviewing → Interviewing), it updates in seeker's My Applications and Activity
* [ ] Recruiter cannot view or update applicants for another recruiter's jobs (403/404)
* [ ] Upload/Replace Resume in Settings; subsequent Apply form pre-fills CV
* [ ] `npm run build` succeeds; ApplyModal/tables work on mobile

**🐞 DEBUG:** Large base64 triggers `PayloadTooLarge` → check `express.json` limit and client-side image resize/compression (max ~1200px via canvas). Map unique index error (E11000) to 409. Stats count mismatch → ensure all status strings use consistent lowercase enums.

**✅ COMMIT:** `phase-7: seeker panel, apply flow, applicants management`

---

### Phase 8 — Plans & Stripe Payment

**Goal:** Plan purchasing, limit upgrades, Billing pages, Admin Payments.

**🔨 BUILD**

1. Server (Section 9): `GET /plans`, `POST /create-checkout-session`, `POST /payment-success` (idempotent), `GET /my-subscription`, `GET /my-payments` — per §9 flow; enable MOCK mode if Stripe key is absent; validate `basic|pro|ultra` plans; disallow purchasing Free plan.
2. Ensure `getEffectivePlan` and limit helpers use real plan and expiry values.
3. Client: `/pricing` (toggle, 3 cards, Most Popular, Current Plan), `/checkout/[plan]` (summary, currency selector, Pay button), `/payment-success` (verify → success/failure state), complete Billing pages for both roles (Current Plan, upgrade options, Payment History), Admin `/admin/payments` (Revenue, plan-wise breakdown, table).
4. Immediately refresh usage meters and limits after payment (re-fetch `/me`/usage).

**🧪 TEST**

* [ ] `emma@example.com` (Free, 3/3) → Pricing → buy Basic (Stripe test card `4242…` or mock) → Success page → limit becomes 6, can apply again
* [ ] Billing reflects new plan, expiry (+30 days), and Payment History entry
* [ ] `david@healthai.com` (Free recruiter) can post a new job after buying Basic (limit 5)
* [ ] Calling `/payment-success` twice with the same `session_id` does not create duplicate records or double-extend expiry
* [ ] Stripe cancel returns to `/pricing` without changing plan
* [ ] Invalid/missing `session_id` shows a clear error without changing plan
* [ ] Admin Payments displays new payment and increments Total Revenue
* [ ] Expired plan (set `planExpiresAt` to past in DB) reverts to Free limits
* [ ] Visiting `/checkout/pro` while logged out redirects to `/login?next=`
* [ ] `npm run build` succeeds

**🐞 DEBUG:** Stripe `No such checkout.session` → mixed test/live keys. Ensure `{CHECKOUT_SESSION_ID}` placeholder is intact in Success URL. Since BDT isn't supported, charge in USD and show converted value in UI. Prevent double-activation via unique index on `stripeSessionId`.

**✅ COMMIT:** `phase-8: plans, stripe checkout, billing and admin payments`

---

### Phase 9 — Polish, Full Test & Deploy

**Goal:** Full 4-role end-to-end testing, UI polish, security audit, and deployment.

**🔨 BUILD / CHECK**

1. **UX Polish:** Audit all pages for loading/empty/error states; consistent spacing/typography; `StatusBadge` used everywhere; focus/aria attributes; Pathly tab titles and favicon.
2. **Responsive:** Test 375px, 768px, 1280px across all panels; zero horizontal scroll.
3. **Security:** Verify `verifyRole` on all `/seeker|recruiter|admin` routes; sanitize/validate inputs; disable MOCK payments in production; restrict CORS to `CLIENT_URL`; omit stack traces in error responses; prevent seeded demo accounts from running in production without `SEED` flag (or inform user); ensure `.env` is absent from both repos.
4. **Code Consistency:** Verify `index.js` section comments; clean up dead code/`console.log`; write README (setup, env, demo accounts, run commands).
5. **Deploy Guide (provide steps to user and config files if helpful):** Server → Render/Railway (all env vars), Client → Vercel (`NEXT_PUBLIC_API_URL`). Update `BETTER_AUTH_URL` and `CLIENT_URL` in production; resolve cross-domain cookies (proxy `/api/auth/*` via Next rewrites or Better Auth cross-domain config). Whitelist hosting IP / `0.0.0.0/0` in Atlas Network Access (test site).

**🧪 TEST (End-to-End)**

* [ ] **Public:** Search/filter/details without login; Apply → login redirect
* [ ] **Seeker:** Register → Apply → Save → Applications → hit limit → buy plan → Apply again
* [ ] **Recruiter:** Register → post job → Pending → (admin approve) → Applicants → change status → hit limit → buy plan
* [ ] **Admin:** Approve/Reject/Block/Unblock, Payments/Revenue
* [ ] **Cross-role:** Status updates made by one role reflect immediately on the other role's views
* [ ] Production build: `npm run build && npm start` (client) and `npm start` (server) succeed
* [ ] Re-run key flows briefly on live deployed URLs
* [ ] Zero unexpected console/network errors

**🐞 DEBUG:** Login cookies failing on live URL → check cross-domain cookies/HTTPS/`sameSite`/rewrites. CORS → verify `CLIENT_URL` (no trailing slash). Render cold starts slow → verify loading states handle initial request latency gracefully.

**✅ COMMIT:** `phase-9: polish, full e2e test, deploy config`

---

## 13. Debug Protocol (When TEST Fails in Any Phase)

1. **Reproduce:** Record the exact step, input, expected outcome, and actual outcome.
2. **Read the full error:** Server logs, browser console, Network tab (status + response body) — not just the first line.
3. **Isolate the failing layer:** Client UI → `apiFetch` → Network → Server route → Middleware → MongoDB. Use targeted checks (curl/logs) at each layer to pinpoint the failure.
4. **One change at a time:** One hypothesis → one fix → re-test. Never change multiple things at once.
5. **Check docs:** For library issues, inspect the docs/types/source of the installed version; do not blindly copy outdated examples from the internet.
6. **After fixing:** Re-run not only the failed test, but the **entire TEST checklist** for that phase plus core flows from previous phases (regression).
7. **Stop after 3 failed attempts** on the same issue: clearly summarize what you tried, what you observed, and likely causes to the user, and ask how to proceed. Do not loop endlessly on the same approach.
8. **Document root causes** in the report (under Bugs fixed) to avoid repeating mistakes.

### Quick Troubleshooting Reference

| Symptom | Check First |
| - | - |
| 401 on all routes | Is token being sent? `Authorization: Bearer`; JWKS URL; token expiry |
| Unexpected 403 | `req.user.role`, `status`, `verifyRole` arguments |
| CORS error | `origin` = `CLIENT_URL`, `credentials`, preflight (OPTIONS) |
| `E11000 duplicate key` | Map unique index violation to 409 |
| Seed runs twice | Idempotency check (whether collection is empty) |
| `Cast to ObjectId` / invalid id | `toObjectId` helper, ID type consistency |
| Next hydration error | Values differing between server and client (dates, localStorage) |
| Stale data displayed | Next fetch cache (`cache: "no-store"`) / state refetch |
| `PayloadTooLargeError` | `express.json({limit})`, client-side image compression |

---

## 14. Progress Tracker (Update only these checkboxes)

* [ ] Phase 0 — Setup & verification
* [ ] Phase 1 — Server foundation
* [ ] Phase 2 — Authentication
* [ ] Phase 3 — Client foundation
* [ ] Phase 4 — Public pages + seed
* [ ] Phase 5 — Recruiter panel
* [ ] Phase 6 — Admin panel
* [ ] Phase 7 — Seeker panel + applicants
* [ ] Phase 8 — Plans & Stripe
* [ ] Phase 9 — Polish & deploy

---

## 15. Kickoff Instruction (User → Agent)

> "Read rule.md completely. Start **Phase 0**. Stop after the phase and provide your report."

Once each phase passes, the user will write: **"Phase N passed. Now start Phase N+1."** In any new chat/session, have the agent read `rule.md` first and check the Progress Tracker to confirm which phase is active.