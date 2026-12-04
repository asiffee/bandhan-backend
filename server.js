require('dotenv').config();
const express = require('express');
const cors = require('cors');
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

const app = express();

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
