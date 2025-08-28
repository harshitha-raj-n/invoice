const express = require('express');
const fs = require('fs');
const path = require('path');
const pdfParse = require('pdf-parse');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const DATA_DIR = path.join(__dirname, 'data');
const PASSENGERS_FILE = path.join(DATA_DIR, 'passengers.json');
const PARSED_FILE = path.join(DATA_DIR, 'parsed.json');
const INVOICES_DIR = path.join(__dirname, 'invoices');

// helper: read/write JSON
function readJSON(file) {
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

// serve PDFs statically
app.use('/invoices', express.static(INVOICES_DIR));

// GET passengers (with statuses)
app.get('/api/passengers', (req, res) => {
  const passengers = readJSON(PASSENGERS_FILE);
  res.json(passengers);
});

// POST download simulation
app.post('/api/download/:id', (req, res) => {
  const passengers = readJSON(PASSENGERS_FILE);
  const id = Number(req.params.id);
  const p = passengers.find(x => x.id === id);
  if (!p) return res.status(404).json({ error: 'Passenger not found' });

  const filename = `invoice_${p.ticketNumber}.pdf`;
  const filePath = path.join(INVOICES_DIR, filename);

  if (fs.existsSync(filePath)) {
    p.downloadStatus = 'Success';
    p.pdfPath = `/invoices/${filename}`;
    writeJSON(PASSENGERS_FILE, passengers);
    return res.json({ status: 'Success', fileUrl: p.pdfPath });
  } else {
    p.downloadStatus = 'Not Found';
    writeJSON(PASSENGERS_FILE, passengers);
    return res.json({ status: 'Not Found' });
  }
});

// parse invoice
function extractFieldsFromText(text) {
  const t = text.replace(/\s+/g, ' ');
  const invoiceNo = (t.match(/Invoice Number[:\- ]([A-Z0-9\-]+)/i) || [])[1] || null;
  const date = (t.match(/Invoice Date[:\- ]([A-Za-z0-9,\s]+)/i) || [])[1] || null;
  const totalDue = (t.match(/Total Due[:\- ]\$?([\d,.]+)/i) || [])[1] || null;
  const subtotal = (t.match(/Subtotal[:\- ]\$?([\d,.]+)/i) || [])[1] || null;
  const tax = (t.match(/Tax.*[:\- ]\$?([\d,.]+)/i) || [])[1] || null;
  const gstin = (t.match(/GSTIN[:\- ]([A-Z0-9]+)/i) || [])[1] || null;

  return { invoiceNo, date, subtotal, tax, totalDue, gstin };
}

app.post('/api/parse/:id', async (req, res) => {
  const passengers = readJSON(PASSENGERS_FILE);
  const parsedList = readJSON(PARSED_FILE) || [];
  const id = Number(req.params.id);
  const p = passengers.find(x => x.id === id);
  if (!p) return res.status(404).json({ error: 'Passenger not found' });
  if (!p.pdfPath) {
    p.parseStatus = 'No PDF';
    writeJSON(PASSENGERS_FILE, passengers);
    return res.status(400).json({ error: 'No PDF to parse' });
  }

  const realPath = path.join(__dirname, p.pdfPath);
  try {
    const buffer = fs.readFileSync(realPath);
    const data = await pdfParse(buffer);
    const fields = extractFieldsFromText(data.text);

    const parsed = { passengerId: p.id, name: p.name, airline: p.airline, ...fields };
    p.parseStatus = 'Success';
    parsedList.push(parsed);

    writeJSON(PARSED_FILE, parsedList);
    writeJSON(PASSENGERS_FILE, passengers);
    res.json({ status: 'Parsed', parsed });
  } catch (err) {
    p.parseStatus = 'Error';
    writeJSON(PASSENGERS_FILE, passengers);
    res.status(500).json({ error: 'Parse failed', details: err.message });
  }
});

// GET parsed invoices
app.get('/api/invoices', (req, res) => {
  const parsed = readJSON(PARSED_FILE);
  res.json(parsed);
});

// GET summary
app.get('/api/summary', (req, res) => {
  const parsed = readJSON(PARSED_FILE);
  const summary = {};
  parsed.forEach(inv => {
    const amt = parseFloat((inv.totalDue || inv.subtotal || '0').replace(/,/g, '')) || 0;
    summary[inv.airline] = (summary[inv.airline] || 0) + amt;
  });
  res.json(summary);
});

// Health check + root
app.get("/", (req, res) => {
  res.json({ message: "Backend is running successfully 🚀" });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// Start server (keep ONE port)
const PORT = 5000;
app.listen(PORT, () => console.log(`✅ Backend running on http://localhost:${PORT}`));
