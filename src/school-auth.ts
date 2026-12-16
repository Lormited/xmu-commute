import { decodeHTMLStrict } from 'entities';
import aesjs from 'aes-js';
import { fromByteArray } from 'base64-js';

function attribute(tag: string, name: string) {
  const quoted = new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(tag);
  if (quoted) return decodeHTMLStrict(quoted[2]);
  return new RegExp(`\\s${name}\\s*=\\s*([^\\s>]+)`, 'i').exec(tag)?.[1];
}

export function hasSchoolCredentialRejection(html: string) {
  // Consume comments, raw text and other tags so lookalikes in attributes are skipped.
  const errorSpan = /<!--[\s\S]*?-->|<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>|<span(\s(?:[^<>"']|"[^"]*"|'[^']*')*)>[\t\n\f\r ]*您提供的用户名或者密码有误[\t\n\f\r ]*<\/span\s*>|<[a-z](?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
  for (const [, , attributes] of html.matchAll(errorSpan)) {
    if (attributes === undefined) continue;
    const id = Array.from(attributes.matchAll(/\s+([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'<>]+))?/g))
      .find(([, name]) => name.toLowerCase() === 'id');
    if (/^(?:"showErrorTip"|'showErrorTip'|showErrorTip)$/.test(id?.[2] ?? '')) return true;
  }
  return false;
}

export function extractSchoolLoginForm(html: string) {
  for (const [form] of html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)) {
    const fields: Record<string, string> = {};
    let salt: string | undefined;
    for (const [input] of form.matchAll(/<input\b[^>]*>/gi)) {
      const value = attribute(input, 'value') ?? '';
      if (attribute(input, 'id') === 'pwdEncryptSalt') salt = value;
      const name = attribute(input, 'name');
      if (name && ['lt', 'execution', 'captcha', 'dllt'].includes(name)) fields[name] = value;
    }
    if (salt && new TextEncoder().encode(salt).length === 16 && fields.execution) return { fields, salt };
  }
  throw Object.assign(Error('INVALID_RESPONSE'), { code: 'INVALID_RESPONSE' });
}

export function encryptSchoolPassword(password: string, salt: string, random: Uint8Array): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTWXYZabcdefhijkmnprstwxyz2345678';
  const chars = Array.from(random, byte => alphabet[byte % alphabet.length]).join('');
  const encoder = new TextEncoder();
  const cipher = new aesjs.ModeOfOperation.cbc(encoder.encode(salt), encoder.encode(chars.slice(0, 16)));
  return fromByteArray(cipher.encrypt(aesjs.padding.pkcs7.pad(encoder.encode(chars.slice(16) + password))));
}
