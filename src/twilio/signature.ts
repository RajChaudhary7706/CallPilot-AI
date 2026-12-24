import twilio from 'twilio';
import type { FastifyRequest } from 'fastify';

export interface SignatureValidationOptions {
  authToken: string;
  validateEnabled: boolean;
  publicBaseUrl?: string;
}

function getHeaderValue(header: string | string[] | undefined): string {
  if (Array.isArray(header)) {
    return header[0] ?? '';
  }
  return header ?? '';
}

export function buildUrlForPath(
  req: FastifyRequest,
  scheme: 'http' | 'https' | 'ws' | 'wss',
  pathWithQuery: string,
  publicBaseUrl?: string,
): string {
  if (publicBaseUrl) {
    const base = new URL(publicBaseUrl);
    const targetProtocol =
      scheme === 'wss' || scheme === 'ws'
        ? base.protocol === 'https:'
          ? 'wss:'
          : 'ws:'
        : base.protocol;
    return `${targetProtocol}//${base.host}${pathWithQuery}`;
  }

  const forwardedProto = getHeaderValue(req.headers['x-forwarded-proto']);
  const host = getHeaderValue(req.headers['x-forwarded-host']) || getHeaderValue(req.headers.host);
  const proto =
    scheme === 'wss' || scheme === 'ws'
      ? forwardedProto === 'http'
        ? 'ws'
        : 'wss'
      : forwardedProto || scheme;

  return `${proto}://${host}${pathWithQuery}`;
}

export function buildPublicRequestUrl(
  req: FastifyRequest,
  scheme: 'http' | 'https' | 'ws' | 'wss',
  publicBaseUrl?: string,
): string {
  return buildUrlForPath(req, scheme, req.raw.url ?? req.url, publicBaseUrl);
}

/**
 * Validates Twilio's X-Twilio-Signature header for standard HTTP POST webhooks.
 */
export function validateTwilioWebhookSignature(
  req: FastifyRequest,
  params: Record<string, string>,
  options: SignatureValidationOptions,
): boolean {
  if (!options.validateEnabled) {
    return true;
  }
  if (!options.authToken) {
    return false;
  }

  const signature = getHeaderValue(req.headers['x-twilio-signature']);
  if (!signature) {
    return false;
  }

  const fullUrl = buildPublicRequestUrl(req, 'https', options.publicBaseUrl);
  return twilio.validateRequest(options.authToken, signature, fullUrl, params);
}

/**
 * Validates Twilio's X-Twilio-Signature header on the initial ConversationRelay WebSocket upgrade handshake.
 * NOTE: URL must exactly match the <ConversationRelay url="wss://..."> attribute, including trailing slash.
 */
export function validateTwilioWebSocketSignature(
  req: FastifyRequest,
  options: SignatureValidationOptions,
): boolean {
  if (!options.validateEnabled) {
    return true;
  }
  if (!options.authToken) {
    return false;
  }

  const signature = getHeaderValue(req.headers['x-twilio-signature']);
  if (!signature) {
    return false;
  }

  const fullUrl = buildPublicRequestUrl(req, 'wss', options.publicBaseUrl);
  return twilio.validateRequest(options.authToken, signature, fullUrl, {});
}
