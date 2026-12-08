require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

const migrate = require('./config/migrate');
const authRoutes = require('./routes/auth');
const postRoutes = require('./routes/posts');
const profileRoutes = require('./routes/profiles');
const adminRoutes = require('./routes/admin');
const proposalRoutes = require('./routes/proposals');
const memberRoutes = require('./routes/member');
const settingsRoutes = require('./routes/settings');
const imageRoutes = require('./routes/images');
const matchmakerRoutes = require('./routes/matchmaker');
const searchRoutes = require('./routes/search');
const subscriberRoutes = require('./routes/subscribers');

const app = express();

// Render sits in front of the server, so trust its address for the visitor's IP.
app.set('trust proxy', 1);
// Safer browser settings (pictures may still be shown on the website's own domain).
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
// Stop people guessing passwords: at most 20 login/register tries per 15 minutes from one place.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries. Please wait 15 minutes and try again.' },
});
app.use(['/api/auth/login', '/api/auth/register', '/api/auth/register-member', '/api/auth/change-password', '/api/auth/2fa'], authLimiter);
// The login code step: also limited, so nobody can try code after code.
// ('/api/auth/login' above already covers '/api/auth/login/verify'.)
// Stop the subscribe form being filled again and again by one place.
const subscribeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries. Please wait and try again.' },
});

app.use(cors());
// Bigger limit so the Admin can save the contact photo.
app.use(express.json({ limit: '4mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.use('/api/auth', authRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/profiles', profileRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/proposals', proposalRoutes);
app.use('/api/member', memberRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/images', imageRoutes);
app.use('/api/matchmaker', matchmakerRoutes);
app.use('/api/search', searchRoutes);
app.post('/api/subscribers', subscribeLimiter);
app.use('/api/subscribers', subscriberRoutes);

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

// Unknown API address: answer in JSON so the website can show a clear message.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// Errors such as a wrong photo type or a photo that is too big.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(400).json({ error: err.message || 'Something went wrong.' });
});

const PORT = process.env.PORT || 5000;

migrate()
  .then(() => console.log('Database is up to date.'))
  .catch((err) => console.error('Database update failed:', err.message))
  .finally(() => {
    app.listen(PORT, () => console.log(`Bandhan backend running on http://localhost:${PORT}`));
  });
