import { decodeHTMLStrict } from 'entities';
import aesjs from 'aes-js';
import { fromByteArray } from 'base64-js';

export function credentialError(html: string) {
  const tip = /<[^>]*\sid\s*=\s*["']showErrorTip["'][^>]*>([^<]*)</i.exec(html)?.[1];
  return !!tip && /^(?:(?:用户名|账号|帐号)或)?密码(?:错误|不正确)[。！!]?$/.test(decodeHTMLStrict(tip).trim());
}


function attribute(tag: string, name: string) {
  const quoted = new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(tag);
  if (quoted) return decodeHTMLStrict(quoted[2]);
  return new RegExp(`\\s${name}\\s*=\\s*([^\\s>]+)`, 'i').exec(tag)?.[1];
}

export function extractSchoolLoginForm(html: string) {
  for (const [form] of html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)) {
    const fields: Record<string, string> = {};
    let salt: string | undefined;
    for (const [input] of form.matchAll(/<input\b[^>]*>/gi)) {
      const value = attribute(input, 'value') ?? '';
      if (attribute(input, 'id') === 'pwdEncryptSalt') salt = value;
      else {
        const name = attribute(input, 'name');
        if (name) fields[name] = value;
      }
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
