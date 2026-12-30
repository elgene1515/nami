// Email for sign-up codes and password resets (stage 4, part B).
// - No SMTP settings: every email is written as a text file into the dev
//   outbox folder on this PC (apps/api/dev-outbox), nothing is sent.
// - SMTP settings (README, "Email setup at home"): real email through
//   nodemailer, loaded only then. Made-up addresses (.local, .test,
//   example.com and the like) still go to the outbox: they cannot receive mail.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { CODE_TTL_MINUTES, type Delivery } from '@nami/shared';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  /** Where an email to this address goes (said in the API's answer, so the app can tell the user where to look). */
  deliveryFor(to: string): Delivery;
  send(message: MailMessage): Promise<Delivery>;
}

/** Special-use names that never receive mail (RFC 2606, RFC 6761, RFC 6762). */
export function isMadeUpAddress(email: string): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
  return /(^|\.)(local|localhost|test|example|invalid)$/.test(domain) || /^example\.(com|net|org)$/.test(domain);
}

type WriteFile = (file: string, text: string) => void;

const writeFile: WriteFile = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
};

/** Writes each email as a .txt file (newest last by name). Dev only: the codes are readable there. */
export class OutboxMailer implements Mailer {
  constructor(
    readonly dir: string,
    private readonly write: WriteFile = writeFile,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  deliveryFor(): Delivery {
    return 'outbox';
  }

  async send(m: MailMessage): Promise<Delivery> {
    const when = this.clock().toISOString();
    const who = m.to.toLowerCase().replace(/[^a-z0-9.@-]/g, '_').slice(0, 80);
    const name = `${when.replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}-${who}.txt`;
    this.write(path.join(this.dir, name), `To: ${m.to}\nSubject: ${m.subject}\nDate: ${when}\n\n${m.text}\n`);
    return 'outbox';
  }
}

/** Online (production): made-up addresses get no email and no outbox file. */
export class RefusingMailer implements Mailer {
  deliveryFor(): Delivery {
    return 'outbox';
  }

  send(): Promise<Delivery> {
    return Promise.reject(new Error('made-up addresses get no email online'));
  }
}

export interface SmtpSettings {
  host: string;
  port: number;
  /** true: TLS from the start (port 465); false: STARTTLS on 587 */
  secure: boolean;
  user: string | null;
  pass: string | null;
  from: string;
}

interface Transport {
  sendMail(m: { from: string; to: string; subject: string; text: string }): Promise<unknown>;
}

/** Real email. nodemailer is imported on the first send, so it is never loaded without SMTP settings. */
export class SmtpMailer implements Mailer {
  private transport: Promise<Transport> | null = null;

  constructor(
    private readonly settings: SmtpSettings,
    private readonly makeTransport: (s: SmtpSettings) => Promise<Transport> = createSmtpTransport,
  ) {}

  deliveryFor(): Delivery {
    return 'email';
  }

  async send(m: MailMessage): Promise<Delivery> {
    this.transport ??= this.makeTransport(this.settings);
    try {
      await (await this.transport).sendMail({ from: this.settings.from, to: m.to, subject: m.subject, text: m.text });
    } catch (e) {
      this.transport = null; // build it again next time (for example after a dropped connection)
      throw e;
    }
    return 'email';
  }
}

async function createSmtpTransport(s: SmtpSettings): Promise<Transport> {
  const { createTransport } = await import('nodemailer');
  return createTransport({
    host: s.host,
    port: s.port,
    secure: s.secure,
    requireTLS: !s.secure, // never send the password or the codes without encryption
    auth: s.user ? { user: s.user, pass: s.pass ?? '' } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });
}

/** Real addresses to SMTP when it is set up; everything else to the outbox. */
export class RoutingMailer implements Mailer {
  constructor(
    private readonly outbox: Mailer,
    private readonly smtp: Mailer | null,
  ) {}

  deliveryFor(to: string): Delivery {
    return this.smtp && !isMadeUpAddress(to) ? 'email' : 'outbox';
  }

  send(m: MailMessage): Promise<Delivery> {
    return this.deliveryFor(m.to) === 'email' ? this.smtp!.send(m) : this.outbox.send(m);
  }
}

export type CodePurpose = 'verify' | 'reset';

/** The email that carries a code. */
export function codeEmail(purpose: CodePurpose, to: string, code: string): MailMessage {
  if (purpose === 'verify') {
    return {
      to,
      subject: 'Nami: your sign-up code',
      text: [
        `Your Nami code is ${code}`,
        '',
        `Enter it in Nami to confirm this email address. It works for ${CODE_TTL_MINUTES} minutes.`,
        '',
        'If you did not sign up for Nami, you can ignore this email.',
      ].join('\n'),
    };
  }
  return {
    to,
    subject: 'Nami: your password reset code',
    text: [
      `Your Nami password reset code is ${code}`,
      '',
      `Enter it in Nami with your new password. It works for ${CODE_TTL_MINUTES} minutes.`,
      '',
      'If you did not ask for this, you can ignore this email: your password stays the same.',
    ].join('\n'),
  };
}
