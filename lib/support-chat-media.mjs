// 在线客服图片附件存储：优先使用 R2 独立前缀，未配置 R2 时回退到 DATA_DIR/support-chat/。
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './db.mjs';

const endpoint = String(process.env.R2_ENDPOINT || '').trim().replace(/\/+$/, '');
const bucket = String(process.env.R2_BUCKET || '').trim();
const region = String(process.env.R2_REGION || 'auto').trim() || 'auto';
const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim();
const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim();
const configured = Boolean(accessKeyId && secretAccessKey && endpoint && bucket);
const client = configured ? new S3Client({
  region,
  endpoint,
  forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
}) : null;

const mediaPrefix = String(process.env.MEDIA_OBJECT_PREFIX || 'model-studio').replace(/^\/+|\/+$/g, '');
const prefix = String(process.env.SUPPORT_CHAT_OBJECT_PREFIX || [mediaPrefix, 'support-chat'].filter(Boolean).join('/')).replace(/^\/+|\/+$/g, '');
const safeSegment = value => String(value || '').replace(/[^a-zA-Z0-9_-]/g, '');

export const SUPPORT_CHAT_MAX_IMAGE_BYTES = Math.max(512 * 1024, Number(process.env.SUPPORT_CHAT_MAX_IMAGE_BYTES || 10 * 1024 * 1024));
export const supportChatR2Ready = configured;

const IMAGE_SIGNATURES = [
  {
    mime: 'image/png',
    ext: 'png',
    match: buf => buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a,
  },
  {
    mime: 'image/jpeg',
    ext: 'jpg',
    match: buf => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  },
  {
    mime: 'image/webp',
    ext: 'webp',
    match: buf => buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP',
  },
  {
    mime: 'image/gif',
    ext: 'gif',
    match: buf => buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a'),
  },
];

export function detectSupportImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  for (const sig of IMAGE_SIGNATURES) {
    if (sig.match(buffer)) return { mimeType: sig.mime, ext: sig.ext };
  }
  return null;
}

export function supportChatObjectKey(userId, ext) {
  const day = new Date().toISOString().slice(0, 10);
  const cleanExt = safeSegment(ext).toLowerCase() || 'png';
  return [prefix, safeSegment(userId) || 'unknown', `${day}-${randomUUID()}.${cleanExt}`].filter(Boolean).join('/');
}

export function isSupportChatObjectKey(key) {
  const value = String(key || '');
  return Boolean(prefix) && value.startsWith(`${prefix}/`) && !value.includes('..') && !value.includes('\\');
}

function localFilePath(objectKey) {
  const relative = String(objectKey || '').slice(prefix.length + 1);
  const baseDir = path.resolve(resolveDataDir(), 'support-chat');
  const fullPath = path.resolve(baseDir, relative);
  if (!fullPath.startsWith(`${baseDir}${path.sep}`)) {
    throw Object.assign(new Error('附件路径无效'), { statusCode: 400 });
  }
  return fullPath;
}

export async function putSupportAttachmentObject(objectKey, buffer, mimeType) {
  if (!isSupportChatObjectKey(objectKey)) {
    throw Object.assign(new Error('附件标识无效'), { statusCode: 400 });
  }
  if (client) {
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      Body: buffer,
      ContentLength: buffer.length,
      ContentType: mimeType,
      CacheControl: 'private, max-age=86400',
    }));
    return { storage: 'r2', objectKey };
  }
  const target = localFilePath(objectKey);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, buffer, { mode: 0o600 });
  return { storage: 'local', objectKey };
}

export async function sendSupportAttachmentResponse(res, attachment) {
  if (!attachment || !isSupportChatObjectKey(attachment.objectKey)) {
    throw Object.assign(new Error('图片不存在'), { statusCode: 404 });
  }
  if (client) {
    const signed = await getSignedUrl(client, new GetObjectCommand({
      Bucket: bucket,
      Key: attachment.objectKey,
      ResponseCacheControl: 'private, max-age=300',
      ResponseContentType: attachment.mimeType || 'image/png',
    }), { expiresIn: 300 });
    res.writeHead(302, {
      Location: signed,
      'Cache-Control': 'private, no-store',
    });
    res.end();
    return;
  }
  const target = localFilePath(attachment.objectKey);
  if (!existsSync(target)) {
    throw Object.assign(new Error('图片文件已过期或不存在'), { statusCode: 404 });
  }
  const data = readFileSync(target);
  res.writeHead(200, {
    'Content-Type': attachment.mimeType || 'image/png',
    'Content-Length': data.length,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}
