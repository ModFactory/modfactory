import nodemailer, { type Transporter } from 'nodemailer'
import { config } from '../config.ts'

export interface Email {
  to: string
  subject: string
  text: string
}

type Send = (email: Email & { from: string }) => Promise<unknown>

/**
 * Whether this server can send email, and what to show about it. Never includes the SMTP URL:
 * it holds a password.
 */
export function emailStatus():
  | { configured: true; from: string; host: string }
  | { configured: false; problem: string | null } {
  if (testSender) return { configured: true, from: 'ModFactory <test@example.com>', host: 'test' }
  if (!config.smtpUrl) return { configured: false, problem: null }
  let host: string
  try {
    const url = new URL(config.smtpUrl)
    if (!/^smtps?:$/.test(url.protocol)) throw new Error()
    host = url.hostname
  } catch {
    return {
      configured: false,
      problem: 'MODFACTORY_SMTP_URL is not an smtp:// or smtps:// address.',
    }
  }
  if (!config.emailFrom)
    return {
      configured: false,
      problem: 'MODFACTORY_EMAIL_FROM is not set, so mail has no sender.',
    }
  return { configured: true, from: config.emailFrom, host }
}

let transport: Transporter | undefined
let testSender: Send | undefined

/** Sends one plain-text email. Throws if email isn't set up or the mail server refuses it. */
export async function sendEmail(email: Email): Promise<void> {
  const status = emailStatus()
  if (!status.configured) throw new Error(status.problem ?? 'Email is not set up on this server.')
  const message = { ...email, from: status.from }
  if (testSender) {
    await testSender(message)
    return
  }
  transport ??= nodemailer.createTransport({
    url: config.smtpUrl,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  })
  try {
    await transport.sendMail(message)
  } catch (err) {
    throw new Error(redact((err as Error).message))
  }
}

/** Mail server errors go to the console and the log: keep the SMTP password out of them. */
function redact(text: string) {
  const { password } = new URL(config.smtpUrl)
  if (!password) return text
  return text.replaceAll(password, '•••').replaceAll(decodeURIComponent(password), '•••')
}

/** Tests send through this instead of SMTP. Pass nothing to go back to no email. */
export function setTestSender(send?: Send) {
  testSender = send
}
