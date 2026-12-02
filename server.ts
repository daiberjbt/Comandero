import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';

dotenv.config();

const PORT = 3000;
const REMOVE_ADS_AMOUNT_COP = 30000;
const MIN_SUPPORT_AMOUNT_COP = 5000;
const CURRENCY = 'COP';
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

// In-memory random fallback for signed entitlement tokens if PAYMENT_ENTITLEMENT_SECRET is unset
const ENTITLEMENT_SECRET =
  process.env.PAYMENT_ENTITLEMENT_SECRET || crypto.randomBytes(32).toString('hex');

const DEFAULT_NEQUI_QR_URL = '/assets/aistudio/Screenshot_20261201-211123_7269169e.jpg';

function findLocalNequiQrAsset(): string | null {
  const publicAssetsDir = path.resolve(import.meta.dirname, 'public', 'assets');
  const candidates = ['nequi-qr.png', 'nequi-qr.jpg', 'nequi-qr.jpeg', 'nequi-qr.webp'];
  for (const file of candidates) {
    if (fs.existsSync(path.join(publicAssetsDir, file))) {
      return `/assets/${file}`;
    }
  }
  return null;
}

function getNequiConfig() {
  const llave = (process.env.NEQUI_LLAVE || '').trim();
  const titular = (process.env.NEQUI_TITULAR || '').trim();
  const envQrUrl = (process.env.NEQUI_QR_URL || '').trim();
  const safeEnvQrUrl =
    envQrUrl && (/^https?:\/\//i.test(envQrUrl) || envQrUrl.startsWith('/assets/'))
      ? envQrUrl
      : '';
  const qrImageUrl = safeEnvQrUrl || findLocalNequiQrAsset() || DEFAULT_NEQUI_QR_URL;

  const activationSecret = (process.env.NEQUI_ACTIVATION_SECRET || '').trim();
  const unlockCodesRaw = (process.env.NEQUI_UNLOCK_CODES || '').trim();
  const unlockCodes = unlockCodesRaw
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);

  return {
    configured: Boolean(llave || qrImageUrl),
    llave,
    titular,
    qrImageUrl,
    removeAdsAmountCop: REMOVE_ADS_AMOUNT_COP,
    minSupportAmountCop: MIN_SUPPORT_AMOUNT_COP,
    currency: CURRENCY,
    activationConfigured: Boolean(activationSecret || unlockCodes.length > 0),
    activationSecret,
    unlockCodes,
  };
}

function constantTimeMatch(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function isValidActivationCode(
  inputCode: string,
  restaurantId: string,
  activationSecret: string,
  unlockCodes: string[]
): boolean {
  const normalized = inputCode.trim().toUpperCase();
  if (!normalized) return false;

  if (activationSecret) {
    const expectedHmac = crypto
      .createHmac('sha256', activationSecret)
      .update(`CMD-ADS:${restaurantId}`)
      .digest('hex')
      .slice(0, 12)
      .toUpperCase();
    const expectedCode = `CMD-${expectedHmac}`;
    if (constantTimeMatch(normalized, expectedCode)) {
      return true;
    }
  }

  for (const allowed of unlockCodes) {
    if (constantTimeMatch(normalized, allowed)) {
      return true;
    }
  }

  return false;
}

function signEntitlement(restaurantId: string, nequiReference: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      restaurantId,
      nequiReference,
      amountCop: REMOVE_ADS_AMOUNT_COP,
      currency: CURRENCY,
      issuedAt: Date.now(),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', ENTITLEMENT_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyEntitlementToken(token: string, restaurantId: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', ENTITLEMENT_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      restaurantId?: string;
      amountCop?: number;
      currency?: string;
    };
    return (
      decoded.restaurantId === restaurantId &&
      decoded.amountCop === REMOVE_ADS_AMOUNT_COP &&
      decoded.currency === CURRENCY
    );
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  // 1. Public Nequi QR & bank key configuration (no gateway, no secrets leaked)
  app.get('/api/payments/nequi-config', (_req: Request, res: Response) => {
    const cfg = getNequiConfig();
    res.json({
      configured: cfg.configured,
      llave: cfg.llave,
      titular: cfg.titular,
      qrImageUrl: cfg.qrImageUrl,
      removeAdsAmountCop: cfg.removeAdsAmountCop,
      minSupportAmountCop: cfg.minSupportAmountCop,
      currency: cfg.currency,
      activationConfigured: cfg.activationConfigured,
    });
  });

  // 2. Server-side verification of activation code after $30.000 COP Nequi QR transfer
  app.post('/api/payments/remove-ads/verify-code', (req: Request, res: Response) => {
    const body = req.body as {
      restaurantId?: unknown;
      code?: unknown;
      nequiReference?: unknown;
    };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    const nequiReference =
      typeof body?.nequiReference === 'string' ? body.nequiReference.trim().slice(0, 64) : '';

    if (!ID_PATTERN.test(restaurantId)) {
      res.status(400).json({ verified: false, error: 'ID de restaurante inválido.' });
      return;
    }

    if (!code || code.length > 128) {
      res.status(400).json({
        verified: false,
        error: 'Ingresa el código de activación recibido tras tu transferencia Nequi.',
      });
      return;
    }

    const cfg = getNequiConfig();
    if (!cfg.activationConfigured) {
      res.status(503).json({
        verified: false,
        error:
          'Los códigos de activación aún no están configurados en el servidor (NEQUI_UNLOCK_CODES o NEQUI_ACTIVATION_SECRET).',
      });
      return;
    }

    if (!isValidActivationCode(code, restaurantId, cfg.activationSecret, cfg.unlockCodes)) {
      res.status(403).json({
        verified: false,
        error: 'El código de activación no es válido para este restaurante.',
      });
      return;
    }

    const entitlementToken = signEntitlement(restaurantId, nequiReference || 'NEQUI-QR');
    res.json({
      verified: true,
      amountCop: REMOVE_ADS_AMOUNT_COP,
      currency: CURRENCY,
      entitlementToken,
    });
  });

  // 3. Check stored entitlement token
  app.post('/api/payments/remove-ads/check-entitlement', (req: Request, res: Response) => {
    const body = req.body as { restaurantId?: unknown; token?: unknown };
    const restaurantId = typeof body?.restaurantId === 'string' ? body.restaurantId.trim() : '';
    const token = typeof body?.token === 'string' ? body.token.trim() : '';

    if (!ID_PATTERN.test(restaurantId) || !token) {
      res.json({ valid: false });
      return;
    }

    res.json({ valid: verifyEntitlementToken(token, restaurantId) });
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Comandero server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
