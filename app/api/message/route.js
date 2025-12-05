
import { NextResponse } from 'next/server';
import fs from 'fs';

const HISTORY_FILE = 'conversation-history.json';
const MODE_FILE = 'user-mode.json';
const FUTURE_FILE = 'future-messages.json';
const MOTIVATION_FILE = 'motivation-users.json';

const WHATSAPP_API_URL = 'http://localhost:2000/send/message';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = 'gemini-2.5-flash-lite';

const MODE_PROMPTS = {
  default: "You are a helpful assistant.",
  savage: "You are sarcastic, savage and brutal.",
  mentor: "You are wise and serious.",
  coder: "You speak like a software engineer.",
  therapist: "You are calm and emotional support.",
  motivator: "You give short, powerful motivation.",
  poet: "Reply in poetic style.",
  spiritual: "Talk spiritually.",
  professor: "Speak like a boring professor.",
  startup: "Talk like a startup founder."
};

//logic for send message
async function sendWhatsAppMessage(message, phone) {
  return fetch(WHATSAPP_API_URL, {
    method: 'POST',
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, message })
  });
}
//user mode logic...which saves user mode like savage, coder etc.
function loadModes() {
  if (!fs.existsSync(MODE_FILE)) return {};
  return JSON.parse(fs.readFileSync(MODE_FILE, 'utf-8'));
}

function saveMode(phone, mode) {
  const data = loadModes();
  data[phone] = mode;
  fs.writeFileSync(MODE_FILE, JSON.stringify(data, null, 2));
}

function getMode(phone) {
  return loadModes()[phone] || "default";
}

//history logic...which saves conversation history

function saveToHistory(role, message, phone) {
  let data = {};
  if (fs.existsSync(HISTORY_FILE)) data = JSON.parse(fs.readFileSync(HISTORY_FILE));
  if (!data[phone]) data[phone] = [];
  data[phone].push({ role, message });
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(data, null, 2));
}

function loadHistory(phone) {
  if (!fs.existsSync(HISTORY_FILE)) return [];
  const data = JSON.parse(fs.readFileSync(HISTORY_FILE));
  return data[phone] || [];
}


// future message logic

function loadFuture() {
  if (!fs.existsSync(FUTURE_FILE)) return [];
  return JSON.parse(fs.readFileSync(FUTURE_FILE));
}

function saveFuture(data) {
  fs.writeFileSync(FUTURE_FILE, JSON.stringify(data, null, 2));
}

function addFuture(phone, message, delay) {
  const data = loadFuture();
  data.push({ phone, message, sendAt: Date.now() + delay });
  saveFuture(data);
}

// Every minute check
setInterval(async () => {
  const now = Date.now();
  let all = loadFuture();

  const due = all.filter(x => x.sendAt <= now);
  const future = all.filter(x => x.sendAt > now);

  for (const msg of due) {
    await sendWhatsAppMessage(`⏰ From your past self:\n${msg.message}`, `${msg.phone}@s.whatsapp.net`);
  }

  saveFuture(future);
}, 60000);


// MOTIVATION

function loadMotivationUsers() {
  if (!fs.existsSync(MOTIVATION_FILE)) return {};
  return JSON.parse(fs.readFileSync(MOTIVATION_FILE));
}

function saveMotivationUsers(data) {
  fs.writeFileSync(MOTIVATION_FILE, JSON.stringify(data, null, 2));
}

function enableMotivation(phone) {
  const data = loadMotivationUsers();

  data[phone] = {
    interval: 6 * 60 * 60 * 1000,
    last: Date.now() + (6 * 60 * 60 * 1000) // push next message forward
  };

  saveMotivationUsers(data);
}


function disableMotivation(phone) {
  const data = loadMotivationUsers();
  delete data[phone];
  saveMotivationUsers(data);
}

function updateMotivationTime(phone, interval) {
  const users = loadMotivationUsers();
  if (!users[phone]) return false;
  users[phone].interval = interval;
  saveMotivationUsers(users);
  return true;
}

// Send motivation
setInterval(async () => {
  const users = loadMotivationUsers();
  const now = Date.now();

  for (const phone in users) {
    if (now - users[phone].last >= users[phone].interval) {
      const msg = await generateMotivation();
      await sendWhatsAppMessage(msg, `${phone}@s.whatsapp.net`);
      users[phone].last = now;
    }
  }

  saveMotivationUsers(users);
}, 60000);


// GEMINI CHAT REPLY

async function generateLLMResponse(text, phone) {
  const mode = getMode(phone);
  const system = MODE_PROMPTS[mode];
  const history = loadHistory(phone);

  const contents = [
    { role: "model", parts: [{ text: system }] },
    ...history.map(h => ({
      role: h.role === 'user' ? 'user' : 'model',
      parts: [{ text: h.message }]
    })),
    { role: "user", parts: [{ text }] }
  ];

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contents }) }
  );

  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || "No AI reply.";
}


async function generateMotivation() {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Generate one short calm motivation line under 12 words." }] }]
      })
    }
  );

  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || "Keep going. This matters.";
}


function parseTime(str) {
  const n = parseInt(str);
  if (str.endsWith("m")) return n * 60 * 1000;
  if (str.endsWith("h")) return n * 60 * 60 * 1000;
  if (str.endsWith("d")) return n * 24 * 60 * 60 * 1000;
  return null;
}

export async function POST(req) {
  const body = await req.json();
  if (!body?.message?.text) return NextResponse.json({ status: "ignored" });

  const phone = body.from.split("@")[0];
  const text = body.message.text.trim().toLowerCase();

  console.log("User:", text, "Phone:", phone);

  // MODE
  if (text.startsWith("/mode")) {
    const mode = text.split(" ")[1];
    if (!MODE_PROMPTS[mode]) {
      await sendWhatsAppMessage("Available modes:\n" + Object.keys(MODE_PROMPTS).join(", "), `${phone}@s.whatsapp.net`);
      return NextResponse.json({ status: "bad_mode" });
    }
    saveMode(phone, mode);
    await sendWhatsAppMessage(`Mode changed to ${mode}`, `${phone}@s.whatsapp.net`);
    return NextResponse.json({ status: "mode_set" });
  }

  // FUTURE
  if (text.startsWith("/future")) {
    const parts = text.split(" ");
    const delay = parseTime(parts[1]);
    const msg = parts.slice(2).join(" ");
    if (!delay || !msg) {
      await sendWhatsAppMessage("Usage: /future 10m message", `${phone}@s.whatsapp.net`);
      return NextResponse.json({ error: "bad_future" });
    }
    addFuture(phone, msg, delay);
    await sendWhatsAppMessage("Saved. I will remind you.", `${phone}@s.whatsapp.net`);
    return NextResponse.json({ status: "future_saved" });
  }

  // MOTIVATION
  if (text === "motivation-on") {
    enableMotivation(phone);
    await sendWhatsAppMessage("Motivation enabled every 6 hours.", `${phone}@s.whatsapp.net`);
    return NextResponse.json({ status: "motivation_on" });
  }

  if (text === "motivation-off") {
    disableMotivation(phone);
    await sendWhatsAppMessage("Motivation disabled.", `${phone}@s.whatsapp.net`);
    return NextResponse.json({ status: "motivation_off" });
  }

  if (text.startsWith("motivation-time")) {
    const value = text.split(" ")[1];
    const interval = parseTime(value);
    if (!interval) {
      await sendWhatsAppMessage("Use: motivation-time 30m / 2h / 1d", `${phone}@s.whatsapp.net`);
      return;
    }
    const ok = updateMotivationTime(phone, interval);
    if (!ok) {
      await sendWhatsAppMessage("Enable first: motivation-on", `${phone}@s.whatsapp.net`);
      return;
    }
    await sendWhatsAppMessage(`Motivation interval set to ${value}`, `${phone}@s.whatsapp.net`);
    return;
  }

  // AI CHAT
  saveToHistory("user", text, phone);
  const reply = await generateLLMResponse(text, phone);
  saveToHistory("assistant", reply, phone);
  await sendWhatsAppMessage(reply, `${phone}@s.whatsapp.net`);

  return NextResponse.json({ status: "sent" });
}

export async function GET() {
  return NextResponse.json({ status: "BOT ACTIVE" });
}
