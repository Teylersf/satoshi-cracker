import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import './globals.css';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

const TITLE = 'Satoshi Nakamoto Wallet Cracker — 21,953 Patoshi Wallets · ~1,097,650 BTC';
const DESCRIPTION =
  "Browser-based brute force against Satoshi Nakamoto's 21,953 known Patoshi wallets. " +
  "Real secp256k1 cryptography, multi-thread Web Workers, NVIDIA GPU support via BitCrack. " +
  "Total prize: ~1,097,650 BTC. Odds: 1 in 10⁶⁸ — theoretically possible, statistically a lottery.";

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f7931a',
  colorScheme: 'dark',
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: TITLE,
    template: '%s · Satoshi Cracker',
  },
  description: DESCRIPTION,
  applicationName: 'Satoshi Cracker',
  generator: 'Next.js',
  referrer: 'origin-when-cross-origin',
  authors: [{ name: 'Taylor Kalin', url: 'https://www.taylorkalin.com' }],
  creator: 'Taylor Kalin',
  publisher: 'Taylor Kalin',
  keywords: [
    'satoshi nakamoto',
    'satoshi wallet',
    'bitcoin genesis block',
    'patoshi pattern',
    'patoshi wallets',
    'bitcoin brute force',
    'crack bitcoin wallet',
    'secp256k1',
    'bitcoin private key',
    'bitcoin puzzle',
    '1 million bitcoin',
    'genesis block bitcoin',
    'satoshi 1.1 million btc',
    'web worker bitcoin',
    'webgpu',
    'bitcrack cuda',
    'nvidia bitcoin',
    'bitcoin lottery',
    'open source bitcoin',
    'next.js bitcoin app',
  ],
  alternates: {
    canonical: '/',
  },
  category: 'cryptography',
  classification: 'educational',
  formatDetection: {
    email: false,
    telephone: false,
    address: false,
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: SITE_URL,
    siteName: 'Satoshi Cracker',
    title: TITLE,
    description: DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    creator: '@taylorkalin',
  },
  icons: {
    icon: [
      {
        url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='22' fill='%23f7931a'/%3E%3Ctext x='50' y='74' font-size='72' text-anchor='middle' fill='%23000' font-family='sans-serif' font-weight='700'%3E%E2%82%BF%3C/text%3E%3C/svg%3E",
        type: 'image/svg+xml',
      },
    ],
  },
  robots: {
    index: true,
    follow: true,
    nocache: false,
    googleBot: {
      index: true,
      follow: true,
      noimageindex: false,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  verification: {
    // Add Google Search Console / Bing verification tokens here once registered:
    // google: 'xxxx',
    // other: { 'msvalidate.01': 'xxxx' },
  },
};

// JSON-LD structured data — helps Google/Bing surface the page as a rich result
const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'Satoshi Nakamoto Wallet Cracker',
  alternateName: 'Satoshi Cracker',
  description: DESCRIPTION,
  url: SITE_URL,
  applicationCategory: 'UtilityApplication',
  applicationSubCategory: 'CryptographyApplication',
  operatingSystem: 'Any (browser-based)',
  browserRequirements: 'Requires a modern browser with Web Workers and WebCrypto support',
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
  },
  author: {
    '@type': 'Person',
    name: 'Taylor Kalin',
    url: 'https://www.taylorkalin.com',
  },
  license: 'https://opensource.org/licenses/MIT',
  keywords:
    'satoshi nakamoto, bitcoin genesis block, bitcoin private key, secp256k1, brute force, patoshi pattern',
  inLanguage: 'en-US',
  isAccessibleForFree: true,
  aggregateRating: undefined,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="preconnect" href="https://data-api.binance.vision" />
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
        <Script
          id="ld-json"
          type="application/ld+json"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
