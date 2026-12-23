const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const JWT_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60;

export interface JwtPayload {
    sub: string;
    iat: number;
    exp: number;
}

function base64UrlEncode(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

function base64UrlDecode(value: string): Uint8Array {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
    return crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign', 'verify'],
    );
}

export async function signJwt(
    subject: string,
    secret: string,
    expiresInSeconds: number = JWT_EXPIRES_IN_SECONDS,
): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'HS256', typ: 'JWT' };
    const payload: JwtPayload = {
        sub: subject,
        iat: now,
        exp: now + expiresInSeconds,
    };

    const encodedHeader = base64UrlEncode(encoder.encode(JSON.stringify(header)));
    const encodedPayload = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
    const data = `${encodedHeader}.${encodedPayload}`;
    const signature = await crypto.subtle.sign('HMAC', await importHmacKey(secret), encoder.encode(data));

    return `${data}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export async function verifyJwt(token: string, secret: string): Promise<JwtPayload | null> {
    const parts = token.split('.');
    if (parts.length !== 3) {
        return null;
    }

    try {
        const header = JSON.parse(decoder.decode(base64UrlDecode(parts[0])));
        if (header?.alg !== 'HS256' || header?.typ !== 'JWT') {
            return null;
        }

        const isValid = await crypto.subtle.verify(
            'HMAC',
            await importHmacKey(secret),
            base64UrlDecode(parts[2]),
            encoder.encode(`${parts[0]}.${parts[1]}`),
        );
        if (!isValid) {
            return null;
        }

        const payload = JSON.parse(decoder.decode(base64UrlDecode(parts[1])));
        if (
            typeof payload?.sub !== 'string' ||
            typeof payload?.iat !== 'number' ||
            typeof payload?.exp !== 'number' ||
            payload.exp <= Math.floor(Date.now() / 1000)
        ) {
            return null;
        }

        return payload as JwtPayload;
    } catch {
        return null;
    }
}

const MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = Array.from({ length: 64 }, (_, i) =>
    Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000),
);

function leftRotate(value: number, amount: number): number {
    return (value << amount) | (value >>> (32 - amount));
}

function wordToHex(value: number): string {
    return [0, 8, 16, 24]
        .map((shift) => ((value >>> shift) & 0xff).toString(16).padStart(2, '0'))
        .join('');
}

export function md5Hex(input: string): string {
    const message = encoder.encode(input);
    const bitLength = message.length * 8;
    const paddedLength = Math.ceil((message.length + 9) / 64) * 64;
    const bytes = new Uint8Array(paddedLength);
    bytes.set(message);
    bytes[message.length] = 0x80;

    const view = new DataView(bytes.buffer);
    view.setUint32(paddedLength - 8, bitLength >>> 0, true);
    view.setUint32(paddedLength - 4, Math.floor(bitLength / 0x100000000), true);

    let a0 = 0x67452301;
    let b0 = 0xefcdab89;
    let c0 = 0x98badcfe;
    let d0 = 0x10325476;

    for (let offset = 0; offset < paddedLength; offset += 64) {
        const words = new Int32Array(16);
        for (let i = 0; i < 16; i++) {
            words[i] = view.getInt32(offset + i * 4, true);
        }

        let a = a0;
        let b = b0;
        let c = c0;
        let d = d0;

        for (let i = 0; i < 64; i++) {
            let f: number;
            let g: number;
            if (i < 16) {
                f = (b & c) | (~b & d);
                g = i;
            } else if (i < 32) {
                f = (d & b) | (~d & c);
                g = (5 * i + 1) % 16;
            } else if (i < 48) {
                f = b ^ c ^ d;
                g = (3 * i + 5) % 16;
            } else {
                f = c ^ (b | ~d);
                g = (7 * i) % 16;
            }

            const rotated = leftRotate((a + f + MD5_K[i] + words[g]) | 0, MD5_S[i]);
            a = d;
            d = c;
            c = b;
            b = (b + rotated) | 0;
        }

        a0 = (a0 + a) | 0;
        b0 = (b0 + b) | 0;
        c0 = (c0 + c) | 0;
        d0 = (d0 + d) | 0;
    }

    return wordToHex(a0) + wordToHex(b0) + wordToHex(c0) + wordToHex(d0);
}
