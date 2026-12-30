import nodemailer from 'nodemailer';

const text = value => String(value ?? '').trim();

/** Reads the outgoing mailbox settings. The password never leaves the server. */
export function mailConfigFromEnv(env = process.env) {
  const user = text(env.MAIL_SMTP_USER);
  const password = String(env.MAIL_SMTP_PASSWORD ?? '');
  const port = Number(env.MAIL_SMTP_PORT);
  return Object.freeze({
    host:text(env.MAIL_SMTP_HOST) || 'smtp.qiye.aliyun.com',
    port:Number.isSafeInteger(port) && port > 0 ? port : 465,
    user,
    password,
    fromName:text(env.MAIL_FROM_NAME) || 'GuGu AI 开放平台',
    configured:Boolean(user && password),
  });
}

export function createMailer({ config = mailConfigFromEnv(), createTransport = nodemailer.createTransport } = {}) {
  let transport = null;
  return {
    configured:config.configured,
    async send({ to, subject, text:plain, html }) {
      if (!config.configured) throw Object.assign(new Error('邮件服务尚未配置'), { statusCode:503 });
      transport ||= createTransport({
        host:config.host,
        port:config.port,
        secure:config.port === 465,
        requireTLS:config.port !== 465,
        auth:{ user:config.user, pass:config.password },
        connectionTimeout:15_000,
        greetingTimeout:15_000,
        socketTimeout:20_000,
      });
      return transport.sendMail({ from:{ name:config.fromName, address:config.user }, to, subject, text:plain, html });
    },
  };
}
