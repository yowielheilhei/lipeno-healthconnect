/* ============================================================
   mailer.js — account emails (verification, password reset,
   invitations, notices).
     smtp    real delivery through the SMTP server in .env
     outbox  development: each message saved as an .eml file in
             storage/mail-outbox and its link printed in the console
     memory  automated tests: messages kept in Mailer.sent
   ============================================================ */
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const config = require('../config');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let transport = null;
function getTransport() {
  if (transport) return transport;
  if (config.mail.transport === 'smtp') transport = nodemailer.createTransport(config.mail.smtp);
  else transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  return transport;
}

const sent = []; // memory transport (tests)
const demoSent = []; // Admin Demo: messages are never delivered, only kept here (last 50)

function layout(title, bodyHtml) {
  return `<!doctype html><html><body style="font-family:Segoe UI,Roboto,Arial,sans-serif;background:#f4f7f8;margin:0;padding:24px;color:#11181c">
  <table role="presentation" width="100%" style="max-width:560px;margin:auto;background:#fff;border:1px solid #dbe2e6;border-radius:12px">
    <tr><td style="padding:18px 22px;border-bottom:1px solid #dbe2e6"><strong style="color:#0f8a7e;font-size:18px">Lipeño HealthConnect</strong></td></tr>
    <tr><td style="padding:22px"><h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>${bodyHtml}</td></tr>
    <tr><td style="padding:14px 22px;border-top:1px solid #dbe2e6;font-size:12px;color:#687076">
      This message was sent by Lipeño HealthConnect, the healthcare facility map of Lipa City. If you did not expect it, you can ignore it.</td></tr>
  </table></body></html>`;
}
const button = (url, label) => `<p style="margin:20px 0"><a href="${esc(url)}" style="background:#0f8a7e;color:#fff;padding:11px 18px;border-radius:10px;text-decoration:none;font-weight:600">${esc(label)}</a></p>
  <p style="font-size:12px;color:#687076">If the button does not work, copy this link into your browser:<br><span style="word-break:break-all">${esc(url)}</span></p>`;

/** Sends one message; never throws for delivery problems in development (logs instead) */
async function send({ to, subject, text, html, link }) {
  const message = { from: config.mail.from, to, subject, text, html };
  if (require('../models/db').isDemo()) {          // demo sessions never send real email
    demoSent.push({ to, subject, link, at: new Date().toISOString() });
    if (demoSent.length > 50) demoSent.shift();
    return { ok: true, demo: true };
  }
  if (config.mail.transport === 'memory') { sent.push({ ...message, link }); return { ok: true }; }
  try {
    const info = await getTransport().sendMail(message);
    if (config.mail.transport === 'outbox') {
      fs.mkdirSync(config.mail.outboxDir, { recursive: true });
      const file = path.join(config.mail.outboxDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${String(to).replace(/[^a-z0-9@._-]/gi, '_')}.eml`);
      fs.writeFileSync(file, info.message);
      if (config.mail.logLinks) console.log(`[mail:outbox] "${subject}" to ${to}${link ? `\n  link: ${link}` : ''}\n  saved: ${path.relative(process.cwd(), file)}`);
      else console.log(`[mail:outbox] "${subject}" saved to ${path.relative(process.cwd(), file)} (configure SMTP_HOST to deliver email)`);
    }
    return { ok: true };
  } catch (err) {
    console.error(`[mail] could not send "${subject}" to ${to}: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

/* ---------- templates ---------- */
// account pages live on the public website; the dashboard is the separate admin app
const url = p => `${config.publicWebsiteUrl}${p}`;
const adminLink = () => `${config.adminUrl}/`;

const templates = {
  verifyEmail(to, name, token) {
    const link = url(`/verify-email.html?token=${encodeURIComponent(token)}`);
    return send({
      to, link, subject: 'Verify your email address',
      text: `Hello ${name},\n\nConfirm your Lipeño HealthConnect account by opening this link (valid for 24 hours):\n${link}\n`,
      html: layout('Verify your email address', `<p>Hello ${esc(name)},</p><p>Thank you for creating a Lipeño HealthConnect account. Please confirm your email address. The link is valid for 24 hours.</p>${button(link, 'Verify email address')}`)
    });
  },
  welcome(to, name) {
    const link = url('/profile.html');
    return send({
      to, link, subject: 'Your account is ready',
      text: `Hello ${name},\n\nYour email address is verified and your account is active. You can now save healthcare facilities: ${link}\n`,
      html: layout('Your account is ready', `<p>Hello ${esc(name)},</p><p>Your email address is verified and your Lipeño HealthConnect account is active. You can now save healthcare facilities for quick access.</p>${button(link, 'Open my profile')}`)
    });
  },
  changeEmail(to, name, token) {
    const link = url(`/verify-email.html?token=${encodeURIComponent(token)}`);
    return send({
      to, link, subject: 'Confirm your new email address',
      text: `Hello ${name},\n\nConfirm that this is your new sign-in email address (valid for 24 hours):\n${link}\n`,
      html: layout('Confirm your new email address', `<p>Hello ${esc(name)},</p><p>Confirm that you want to use this address to sign in to Lipeño HealthConnect. The link is valid for 24 hours.</p>${button(link, 'Confirm new email')}`)
    });
  },
  emailChangeRequested(to, name, newEmail) {
    return send({
      to, subject: 'Email change requested',
      text: `Hello ${name},\n\nA change of your sign-in email to ${newEmail} was requested. If this was not you, change your password immediately.\n`,
      html: layout('Email change requested', `<p>Hello ${esc(name)},</p><p>A change of your sign-in email address to <strong>${esc(newEmail)}</strong> was requested. Your current address stays active until the new one is confirmed.</p><p>If this was not you, sign in and change your password immediately.</p>`)
    });
  },
  passwordReset(to, name, token) {
    const link = url(`/reset-password.html?token=${encodeURIComponent(token)}`);
    return send({
      to, link, subject: 'Reset your password',
      text: `Hello ${name},\n\nUse this link to choose a new password (valid for 1 hour, single use):\n${link}\n\nIf you did not ask for this, ignore this email.\n`,
      html: layout('Reset your password', `<p>Hello ${esc(name)},</p><p>We received a request to reset your password. The link is valid for 1 hour and can be used once.</p>${button(link, 'Choose a new password')}<p>If you did not ask for this, you can ignore this email; your password stays the same.</p>`)
    });
  },
  passwordChanged(to, name) {
    return send({
      to, subject: 'Your password was changed',
      text: `Hello ${name},\n\nThe password of your Lipeño HealthConnect account was changed. If this was not you, reset your password now: ${url('/forgot-password.html')}\n`,
      html: layout('Your password was changed', `<p>Hello ${esc(name)},</p><p>The password of your account was just changed. If this was not you, <a href="${esc(url('/forgot-password.html'))}">reset your password</a> immediately.</p>`)
    });
  },
  invitation(to, name, roleName, token, invitedBy) {
    const link = url(`/accept-invite.html?token=${encodeURIComponent(token)}`);
    return send({
      to, link, subject: 'You are invited to administer Lipeño HealthConnect',
      text: `Hello ${name},\n\n${invitedBy} invited you as ${roleName} of Lipeño HealthConnect. Set your password with this link (valid for 7 days):\n${link}\n`,
      html: layout('Administrator invitation', `<p>Hello ${esc(name)},</p><p>${esc(invitedBy)} invited you to join Lipeño HealthConnect as <strong>${esc(roleName)}</strong>. Set your password to activate the account. The link is valid for 7 days.</p>${button(link, 'Accept invitation')}`)
    });
  },
  accessDecision(to, name, approved, notes) {
    return send({
      to, subject: approved ? 'Administrative access approved' : 'Administrative access request',
      text: `Hello ${name},\n\nYour request for administrative access was ${approved ? 'approved. Sign in at ' + adminLink() : 'not approved.'}${notes ? `\n\nNote: ${notes}` : ''}\n`,
      html: layout(approved ? 'Administrative access approved' : 'Administrative access request',
        `<p>Hello ${esc(name)},</p><p>Your request for administrative access was <strong>${approved ? 'approved' : 'not approved'}</strong>.</p>${notes ? `<p>Note from the administrator: ${esc(notes)}</p>` : ''}${approved ? button(adminLink(), 'Open the dashboard') : ''}`)
    });
  }
};

module.exports = { send, templates, sent, demoSent, transportName: () => (require('../models/db').isDemo() ? 'demo (not delivered)' : config.mail.transport) };
