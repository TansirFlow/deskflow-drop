'use strict';

const { Notification } = require('electron');
const nodemailer = require('nodemailer');
const { formatAlert, normalizeAlertSettings } = require('./alerts');

class AlertNotifier {
  constructor(options = {}) {
    this.getSettings = options.getSettings || (() => null);
  }

  async send(event, settingsOverride) {
    const settings = normalizeAlertSettings(settingsOverride || this.getSettings());
    if (event.type !== 'test' && !settings.enabled) return { skipped: true };
    const message = formatAlert(event);
    const results = await Promise.allSettled([
      this.sendSystem(settings, message),
      this.sendWebhook(settings, event, message),
      this.sendSmtp(settings, message)
    ]);
    const names = ['system', 'webhook', 'smtp'];
    const summary = {};
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        summary[names[index]] = { ok: true, skipped: Boolean(result.value?.skipped) };
      } else {
        summary[names[index]] = { ok: false, error: result.reason?.message || String(result.reason) };
      }
    });
    return summary;
  }

  async sendSystem(settings, message) {
    if (!settings.channels.system) return { skipped: true };
    if (!Notification.isSupported()) throw new Error('系统通知不可用');
    new Notification({ title: message.title, body: message.body }).show();
    return { skipped: false };
  }

  async sendWebhook(settings, event, message) {
    const channel = settings.channels.webhook;
    if (!channel.enabled || !channel.url) return { skipped: true };
    const response = await fetch(channel.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app: 'deskflow-drop',
        event: event.type,
        host: event.host,
        rule: event.rule || null,
        label: event.label || '',
        value: event.value ?? null,
        unit: event.unit || '',
        threshold: event.threshold ?? null,
        message: message.message,
        timestamp: event.timestamp
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`Webhook 返回 HTTP ${response.status}`);
    return { skipped: false };
  }

  async sendSmtp(settings, message) {
    const smtp = settings.channels.smtp;
    if (!smtp.enabled || !smtp.host || !smtp.to) return { skipped: true };
    const transport = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? { user: smtp.user, pass: smtp.password } : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    });
    try {
      await transport.sendMail({
        from: smtp.from || smtp.user || smtp.to,
        to: smtp.to.split(/[,;]/).map((part) => part.trim()).filter(Boolean).join(', '),
        subject: message.title,
        text: message.body
      });
    } finally {
      transport.close?.();
    }
    return { skipped: false };
  }
}

module.exports = { AlertNotifier };
