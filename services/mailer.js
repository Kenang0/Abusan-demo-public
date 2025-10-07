import nodemailer from 'nodemailer';

let transporterPromise = null;

const buildTransporter = async () => {
  const emailUser = (process.env.EMAIL_FROM || '').trim();
  const rawPass = process.env.EMAIL_PASS || process.env.EMAIL_PASSWORD || '';
  const emailPass = rawPass.replace(/\s+/g, '');
  if (!emailUser || !emailPass) {
    throw new Error('EMAIL_FROM dan EMAIL_PASS wajib diset di environment.');
  }

  const host = process.env.EMAIL_HOST?.trim() || 'smtp.gmail.com';
  const port = process.env.EMAIL_PORT ? Number(process.env.EMAIL_PORT) : 465;
  const secure = process.env.EMAIL_SECURE ? process.env.EMAIL_SECURE === 'true' : port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user: emailUser,
      pass: emailPass
    }
  });
};

const getTransporter = async () => {
  if (!transporterPromise) {
    transporterPromise = buildTransporter();
  }
  return transporterPromise;
};

export async function sendMail({ to, subject, html, text }) {
  if (!to) throw new Error('Alamat email tujuan wajib diisi.');
  if (!subject) throw new Error('Subjek email wajib diisi.');

  const senderName = process.env.EMAIL_SENDER_NAME?.trim() || 'Abusan Karawaci';
  const from = `${senderName} <${process.env.EMAIL_FROM}>`;

  const transporter = await getTransporter();
  const payload = {
    from,
    to,
    subject,
    text: text || '',
    html: html || ''
  };

  await transporter.sendMail(payload);
}
