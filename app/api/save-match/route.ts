import { NextRequest, NextResponse } from 'next/server';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type MatchPayload = {
  privkey?: string;
  address?: string;
  btc?: string;
  usd?: string;
};

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as MatchPayload;
    const ts = new Date().toISOString().replace('T', ' ').replace(/\..+/, '');
    const entry =
      [
        '==================== MATCH FOUND ====================',
        `Timestamp:    ${ts}`,
        `Private Key:  ${body.privkey ?? ''}`,
        `Address:      ${body.address ?? ''}`,
        `BTC Balance:  ${body.btc ?? ''}`,
        `USD Value:    ${body.usd ?? ''}`,
        `Source:       Satoshi Cracker (Next.js)`,
        '=====================================================',
        '',
      ].join('\n') + '\n';

    const file = join(process.cwd(), 'found_keys.txt');
    await appendFile(file, entry, 'utf8');

    return NextResponse.json({ ok: true, file });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}
