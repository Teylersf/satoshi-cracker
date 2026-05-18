import { ImageResponse } from 'next/og';

export const runtime = 'edge';
export const alt = "Satoshi Nakamoto Wallet Cracker — 21,953 Patoshi wallets, ~1,097,650 BTC";
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          height: '100%',
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          justifyContent: 'center',
          padding: 80,
          background:
            'radial-gradient(ellipse at top, rgba(247, 147, 26, 0.16) 0%, transparent 60%), linear-gradient(135deg, #050505 0%, #131110 100%)',
          fontFamily: 'system-ui, sans-serif',
          color: '#fafafa',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 24,
            marginBottom: 28,
          }}
        >
          <div
            style={{
              width: 96,
              height: 96,
              borderRadius: 22,
              background: 'linear-gradient(135deg, #ffaa3a 0%, #f7931a 50%, #e87a00 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 56,
              fontWeight: 800,
              color: '#000',
              boxShadow: '0 8px 32px rgba(247, 147, 26, 0.4)',
            }}
          >
            ₿
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ fontSize: 22, color: '#f7931a', letterSpacing: 4, fontWeight: 600 }}>
              SATOSHI CRACKER
            </div>
            <div style={{ fontSize: 18, color: '#a3a3a3', marginTop: 4 }}>
              real secp256k1 · multi-thread · GPU
            </div>
          </div>
        </div>

        <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1.5 }}>
          21,953 Patoshi Wallets
        </div>
        <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1.5 }}>
          <span style={{ color: '#f7931a' }}>≈ 1,097,650 BTC</span>
        </div>

        <div style={{ fontSize: 26, color: '#a3a3a3', marginTop: 28, maxWidth: 980, lineHeight: 1.4 }}>
          Browser-based brute force against Satoshi Nakamoto&apos;s genesis-era wallets.
          Theoretically possible — odds: 1 in 10⁶⁸.
        </div>

        <div
          style={{
            display: 'flex',
            gap: 16,
            marginTop: 48,
            fontSize: 20,
            color: '#737373',
            fontFamily: 'monospace',
          }}
        >
          <div style={{ display: 'flex' }}>secp256k1 → SHA-256 → RIPEMD-160 → O(1) lookup</div>
        </div>
      </div>
    ),
    { ...size }
  );
}
