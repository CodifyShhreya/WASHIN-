 require('dotenv').config();
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const twilio = require('twilio');
const { db, save } = require('./lib/store');
const sms = require('./lib/sms');
const T = require('./lib/templates');
const { startScheduler } = require('./lib/scheduler');

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

const STATUSES = ['received', 'washing', 'ready', 'delivered'];
const E164 = /^\+[1-9]\d{7,14}$/;

// ---------- Twilio inbound webhook (before dashboard auth) ----------
app.post('/webhooks/sms', async (req, res) => {
  if (sms.live && process.env.PUBLIC_URL) {
    const ok = twilio.validateRequest(
      process.env.TWILIO_AUTH_TOKEN, req.get('X-Twilio-Signature') || '',
      process.env.PUBLIC_URL.replace(/\/$/, '') + '/webhooks/sms', req.body
    );
    if (!ok) return res.status(403).send('Invalid signature');
  }
  const from = (req.body.From || '').trim();
  const text = (req.body.Body || '').trim().toUpperCase();
  sms.log({ direction: 'in', to: 'WASHIN', from, body: req.body.Body || '', status: 'received' });

  const mine = db.orders.filter((o) => o.phone === from && ['received', 'washing', 'ready'].includes(o.status));
  const order = mine[mine.length - 1];
  let reply;

  if (['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL ALL'].includes(text)) {
    if (!db.optouts.includes(from)) db.optouts.push(from);
    save(); reply = T.optout();
  } else if (text === 'START') {
    db.optouts = db.optouts.filter((p) => p !== from);
    save(); reply = T.optin();
  } else if (text === 'STATUS') {
    reply = order ? T.status(order) : T.noOrder();
  } else if (text === 'CANCEL') {
    if (order) { order.status = 'cancelled'; save(); reply = T.cancelled(order); }
    else reply = T.noOrder();
  } else {
    reply = T.help();
  }
  if (!db.optouts.includes(from) || text === 'STOP') {
    sms.log({ to: from, body: reply, status: 'replied', orderId: order ? order.id : null });
  }
  const twiml = new twilio.twiml.MessagingResponse();
  twiml.message(reply);
  res.type('text/xml').send(twiml.toString());
});

// ---------- Dashboard auth (basic) ----------
app.use((req, res, next) => {
  const pass = process.env.ADMIN_PASS;
  if (!pass) return next();
  const [scheme, token] = (req.get('Authorization') || '').split(' ');
  if (scheme === 'Basic' && token) {
    const [u, p] = Buffer.from(token, 'base64').toString().split(':');
    const a = Buffer.from(`${u}:${p}`), b = Buffer.from(`${process.env.ADMIN_USER || 'admin'}:${pass}`);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="WASHIN"').status(401).send('Login required');
});
app.use(express.static(path.join(__dirname, 'public')));

// ---------- API ----------
app.get('/api/state', (req, res) => {
  res.json({
    live: sms.live,
    orders: db.orders.slice(-200),
    messages: db.messages.slice(-40).reverse(),
    optouts: db.optouts.length
  });
});

app.post('/api/orders', async (req, res) => {
  const { name, phone, service, pickupAt } = req.body;
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Enter the customer name.' });
  if (!E164.test(phone || '')) return res.status(400).json({ error: 'Phone must include country code, like +971501234567.' });
  const when = new Date(pickupAt);
  if (isNaN(when)) return res.status(400).json({ error: 'Choose a valid pickup time.' });

  const order = {
    id: crypto.randomUUID(), code: String(Math.floor(1000 + Math.random() * 9000)),
    name: String(name).trim().slice(0, 60), phone, service: String(service || 'Wash & fold').slice(0, 40),
    pickupAt: when.toISOString(), status: 'received', createdAt: new Date().toISOString(),
    reminded: false, nudged: false
  };
  db.orders.push(order); save();
  await sms.send(order.phone, T.confirmed(order), order.id);
  res.status(201).json(order);
});

app.patch('/api/orders/:id/status', async (req, res) => {
  const order = db.orders.find((o) => o.id === req.params.id);
  const { status } = req.body;
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (![...STATUSES, 'cancelled'].includes(status)) return res.status(400).json({ error: 'Unknown status.' });
  order.status = status;
  if (status === 'ready') order.readyAt = new Date().toISOString();
  save();
  if (T[status]) await sms.send(order.phone, T[status](order), order.id);
  res.json(order);
});

app.post('/api/broadcast', async (req, res) => {
  const message = String(req.body.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Write a message first.' });
  if (message.length > 300) return res.status(400).json({ error: 'Keep broadcasts under 300 characters.' });
  const active = req.body.audience === 'active';
  const pool = db.orders.filter((o) => !active || ['received', 'washing', 'ready'].includes(o.status));
  const phones = [...new Set(pool.map((o) => o.phone))].filter((p) => !db.optouts.includes(p));
  for (const p of phones) await sms.send(p, `WASHIN: ${message} Reply STOP to opt out.`);
  res.json({ sent: phones.length });
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`WASHIN running on http://localhost:${port} (${sms.live ? 'LIVE Twilio' : 'MOCK mode, no SMS sent'})`);
  if (!process.env.ADMIN_PASS) console.warn('Warning: ADMIN_PASS is not set. Dashboard is open.');
  startScheduler();
});
