import { google } from 'googleapis';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];
const DEFAULT_RANGE = 'Orders!A:E';
const HEADERS = ['Kode Pesanan', 'Waktu', 'Metode', 'Ringkasan Item', 'Total'];

let sheetsClientPromise = null;

const normaliseKey = (value = '') => {
  return value
    .trim()
    .replace(/^"|"$/g, '')
    .replace(/\\n/g, '\n')
    .replace(/\r/g, '');
};

const columnToIndex = (col = 'A') => {
  const letters = col.toUpperCase().replace(/[^A-Z]/g, '');
  let sum = 0;
  for (let i = 0; i < letters.length; i += 1) {
    sum *= 26;
    sum += letters.charCodeAt(i) - 64;
  }
  return sum || 1;
};

const indexToColumn = (index = 1) => {
  let n = index;
  let result = '';
  while (n > 0) {
    const remainder = (n - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'A';
};

const parseRange = (rawRange = DEFAULT_RANGE, columnCount = HEADERS.length) => {
  const cleaned = (rawRange || DEFAULT_RANGE).trim();
  if (!cleaned) return parseRange(DEFAULT_RANGE, columnCount);

  if (!cleaned.includes('!')) {
    const startColumn = 'A';
    const endColumn = indexToColumn(columnToIndex(startColumn) + columnCount - 1);
    return { sheetName: cleaned, startColumn, endColumn };
  }

  const [sheetNameRaw, columnPartRaw = ''] = cleaned.split('!');
  const sheetName = sheetNameRaw || DEFAULT_RANGE.split('!')[0];
  const columnPart = columnPartRaw.replace(/\s+/g, '').toUpperCase();

  if (!columnPart) {
    const startColumn = 'A';
    const endColumn = indexToColumn(columnToIndex(startColumn) + columnCount - 1);
    return { sheetName, startColumn, endColumn };
  }

  const rangeMatch = columnPart.match(/^([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/);
  if (!rangeMatch) {
    const startColumn = 'A';
    const endColumn = indexToColumn(columnToIndex(startColumn) + columnCount - 1);
    return { sheetName, startColumn, endColumn };
  }

  const startColumn = rangeMatch[1] || 'A';
  const endColumn = rangeMatch[3]
    || indexToColumn(columnToIndex(startColumn) + columnCount - 1);

  return { sheetName, startColumn, endColumn };
};

const buildAuthClient = async () => {
  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
  const privateKeyRaw = process.env.GOOGLE_PRIVATE_KEY;

  if (!clientEmail || !privateKeyRaw) {
    throw new Error('Google Sheets credentials are not fully configured.');
  }

  const privateKey = normaliseKey(privateKeyRaw);
  const auth = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes: SCOPES
  });
  await auth.authorize();
  return google.sheets({ version: 'v4', auth });
};

const getSheetsClient = () => {
  if (!sheetsClientPromise) {
    sheetsClientPromise = buildAuthClient().catch((err) => {
      sheetsClientPromise = null;
      throw err;
    });
  }
  return sheetsClientPromise;
};

const ensureHeaderRow = async ({ sheets, spreadsheetId, sheetName, startColumn, endColumn }) => {
  const headerRange = `${sheetName}!${startColumn}1:${endColumn}1`;
  try {
    const { data } = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: headerRange
    });
    const hasValues = (data.values?.[0] || []).some((cell) => typeof cell === 'string' && cell.trim());
    if (hasValues) return;
  } catch (err) {
    if (err.code !== 404) throw err;
  }

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: headerRange,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [HEADERS] }
  });
};

const getNextRowIndex = async ({ sheets, spreadsheetId, sheetName, startColumn }) => {
  const columnRange = `${sheetName}!${startColumn}:${startColumn}`;
  const { data } = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: columnRange,
    majorDimension: 'ROWS'
  });
  const values = data.values || [];
  return values.length + 1;
};

const buildRowValues = ({ order, items }) => {
  const formatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  const createdAt = order.createdAt
    ? formatter.format(new Date(order.createdAt))
    : '';

  const itemsSummary = (items || [])
    .map((item) => {
      const qty = Number(item.quantity) || 0;
      const price = Number(item.product_price) || 0;
      return `${item.product_name || ''} x${qty} (Rp ${new Intl.NumberFormat('id-ID').format(price)})`;
    })
    .join('\n');

  const totalFormatted = `Rp ${new Intl.NumberFormat('id-ID').format(Number(order.total) || 0)}`;

  return [
    order.code || `ORD-${order.id}`,
    createdAt,
    order.paymentMethod || 'Tunai',
    itemsSummary,
    totalFormatted
  ];
};

export const appendOrderToSheet = async ({ order, items }) => {
  const spreadsheetId = process.env.GOOGLE_SHEETS_ID;
  const rangeInfo = parseRange(process.env.GOOGLE_SHEETS_RANGE, HEADERS.length);

  if (!spreadsheetId) {
    throw new Error('GOOGLE_SHEETS_ID is not set.');
  }

  const sheets = await getSheetsClient();
  await ensureHeaderRow({ sheets, spreadsheetId, ...rangeInfo });

  const nextRowIndex = await getNextRowIndex({ sheets, spreadsheetId, ...rangeInfo });
  const rowValues = buildRowValues({ order, items });

  const startColumnIndex = columnToIndex(rangeInfo.startColumn);
  const endColumn = rangeInfo.endColumn
    || indexToColumn(startColumnIndex + rowValues.length - 1);

  const targetRange = `${rangeInfo.sheetName}!${rangeInfo.startColumn}${nextRowIndex}:${endColumn}${nextRowIndex}`;

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: targetRange,
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      majorDimension: 'ROWS',
      values: [rowValues]
    }
  });
};

export const isGoogleSheetsConfigured = () => {
  return Boolean(
    process.env.GOOGLE_CLIENT_EMAIL
    && process.env.GOOGLE_PRIVATE_KEY
    && process.env.GOOGLE_SHEETS_ID
  );
};
