import {EddsaTokenGenerator} from '../../src/core/eddsa-token-generator.service';
import {Environment} from '../../src/config/environment.service';
import {CryptUtil} from '../../src/util/crypt.util';

const TEST_ISSUER = 'https://auth.test.example.com';

function createConfig(): Environment {
    return {
        get: jest.fn((key: string, defaultValue?: any) => {
            if (key === 'TOKEN_EXPIRATION_TIME') return '1h';
            if (key === 'ISSUER') return TEST_ISSUER;
            return defaultValue ?? null;
        }),
    } as unknown as Environment;
}

function decodeSegment(segment: string): any {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8'));
}

describe('EddsaTokenGenerator', () => {
    const keyPair = CryptUtil.generateKeyPair('EdDSA');
    const otherKeyPair = CryptUtil.generateKeyPair('EdDSA');
    let generator: EddsaTokenGenerator;

    beforeEach(() => {
        generator = new EddsaTokenGenerator(createConfig());
    });

    it('signs compact JWS tokens with EdDSA header and verifies them back', async () => {
        const token = await generator.sign(
            {sub: 'user-1', custom: 'value', count: 3},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );

        const parts = token.split('.');
        expect(parts).toHaveLength(3);
        expect(decodeSegment(parts[0])).toEqual({alg: 'EdDSA', typ: 'JWT', kid: 'kid-1'});

        const payload = decodeSegment(parts[1]);
        expect(payload).toMatchObject({sub: 'user-1', custom: 'value', count: 3});
        expect(payload.iss).toEqual(TEST_ISSUER);
        expect(typeof payload.iat).toEqual('number');
        expect(payload.exp).toEqual(payload.iat + 3600);

        const verified = await generator.verify(token, {publicKey: keyPair.publicKey});
        expect(verified).toMatchObject({sub: 'user-1', custom: 'value', count: 3});
    });

    it('honors explicit expiresIn and issuer options', async () => {
        const token = await generator.sign(
            {sub: 'user-1'},
            {
                privateKey: keyPair.privateKey,
                keyid: 'kid-1',
                issuer: 'https://override.example.com',
                expiresIn: '2h',
            },
        );
        const payload = decodeSegment(token.split('.')[1]);
        expect(payload.iss).toEqual('https://override.example.com');
        expect(payload.exp).toEqual(payload.iat + 7200);
    });

    it('rejects expired tokens and applies clockTolerance / ignoreExpiration', async () => {
        const now = Math.floor(Date.now() / 1000);
        const token = await generator.sign(
            {sub: 'user-1', iat: now - 100},
            {privateKey: keyPair.privateKey, keyid: 'kid-1', expiresIn: 50},
        );

        await expect(generator.verify(token, {publicKey: keyPair.publicKey}))
            .rejects.toThrow(/jwt expired/);

        // 10s past expiry is inside a 60s tolerance
        await expect(generator.verify(token, {
            publicKey: keyPair.publicKey,
            clockTolerance: 60,
        })).resolves.toMatchObject({sub: 'user-1'});

        // id_token_hint accepts expired tokens
        await expect(generator.verify(token, {
            publicKey: keyPair.publicKey,
            ignoreExpiration: true,
        })).resolves.toMatchObject({sub: 'user-1'});
    });

    it('rejects not-yet-valid tokens unless within tolerance or ignored', async () => {
        const now = Math.floor(Date.now() / 1000);
        const token = await generator.sign(
            {sub: 'user-1', iat: now, nbf: now + 100},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );

        await expect(generator.verify(token, {publicKey: keyPair.publicKey}))
            .rejects.toThrow(/jwt not active/);

        await expect(generator.verify(token, {
            publicKey: keyPair.publicKey,
            clockTolerance: 200,
        })).resolves.toMatchObject({sub: 'user-1'});

        await expect(generator.verify(token, {
            publicKey: keyPair.publicKey,
            ignoreNotBefore: true,
        })).resolves.toMatchObject({sub: 'user-1'});
    });

    it('rejects tokens whose header alg is not EdDSA even when algorithms allows it', async () => {
        const token = await generator.sign(
            {sub: 'user-1'},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );
        const parts = token.split('.');
        const header = {...decodeSegment(parts[0]), alg: 'RS256'};
        const tampered = `${Buffer.from(JSON.stringify(header)).toString('base64url')}.${parts[1]}.${parts[2]}`;

        await expect(generator.verify(tampered, {
            publicKey: keyPair.publicKey,
            algorithms: ['RS256', 'EdDSA'] as any,
        })).rejects.toThrow(/invalid algorithm/);
    });

    it('rejects verification when algorithms allowlist excludes EdDSA', async () => {
        const token = await generator.sign(
            {sub: 'user-1'},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );

        await expect(generator.verify(token, {
            publicKey: keyPair.publicKey,
            algorithms: ['RS256'],
        })).rejects.toThrow(/invalid algorithm/);
    });

    it('rejects tampered payloads and signatures', async () => {
        const token = await generator.sign(
            {sub: 'user-1', role: 'user'},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );
        const parts = token.split('.');
        const payload = {...decodeSegment(parts[1]), role: 'admin'};
        const tampered = `${parts[0]}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${parts[2]}`;

        await expect(generator.verify(tampered, {publicKey: keyPair.publicKey}))
            .rejects.toThrow(/invalid signature/);

        const truncated = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -4)}AAAA`;
        await expect(generator.verify(truncated, {publicKey: keyPair.publicKey}))
            .rejects.toThrow(/invalid signature/);
    });

    it('rejects verification with a different public key', async () => {
        const token = await generator.sign(
            {sub: 'user-1'},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );

        await expect(generator.verify(token, {publicKey: otherKeyPair.publicKey}))
            .rejects.toThrow(/invalid signature/);
    });

    it('checks issuer, audience, subject, jwtid and nonce options', async () => {
        const token = await generator.sign(
            {sub: 'user-1', aud: ['client-1'], jti: 'jti-1', nonce: 'nonce-1'},
            {
                privateKey: keyPair.privateKey,
                keyid: 'kid-1',
                issuer: TEST_ISSUER,
            },
        );

        await expect(generator.verify(token, {
            publicKey: keyPair.publicKey,
            issuer: TEST_ISSUER,
            audience: 'client-1',
            subject: 'user-1',
            jwtid: 'jti-1',
            nonce: 'nonce-1',
        })).resolves.toMatchObject({sub: 'user-1'});

        await expect(generator.verify(token, {publicKey: keyPair.publicKey, issuer: 'https://wrong'}))
            .rejects.toThrow(/issuer invalid/);
        await expect(generator.verify(token, {publicKey: keyPair.publicKey, audience: 'client-2'}))
            .rejects.toThrow(/audience invalid/);
        await expect(generator.verify(token, {publicKey: keyPair.publicKey, subject: 'other'}))
            .rejects.toThrow(/subject invalid/);
    });

    it('returns {header, payload, signature} when complete is true', async () => {
        const token = await generator.sign(
            {sub: 'user-1'},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );

        const complete = await generator.verify(token, {
            publicKey: keyPair.publicKey,
            complete: true,
        });

        expect(complete.header).toEqual({alg: 'EdDSA', typ: 'JWT', kid: 'kid-1'});
        expect(complete.payload).toMatchObject({sub: 'user-1'});
        expect(complete.signature).toEqual(token.split('.')[2]);
    });

    it('decode / decodeComplete parse tokens without verifying and handle malformed input', async () => {
        const token = await generator.sign(
            {sub: 'user-1'},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );

        expect(generator.decode(token)).toMatchObject({sub: 'user-1'});
        expect(generator.decodeComplete(token)).toMatchObject({
            header: {alg: 'EdDSA', kid: 'kid-1'},
            payload: {sub: 'user-1'},
        });
        expect(generator.decode('not-a-jwt')).toBeNull();
        expect(generator.decodeComplete('not-a-jwt')).toEqual({header: {}, payload: {}});
    });

    it('rejects non-Ed25519 keys and non-object payloads', async () => {
        const rsaKeyPair = CryptUtil.generateKeyPair('RS256');

        await expect(generator.sign(
            {sub: 'user-1'},
            {privateKey: rsaKeyPair.privateKey, keyid: 'kid-1'},
        )).rejects.toThrow(/Ed25519 private key/);

        await expect(generator.sign(
            'not-an-object' as any,
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        )).rejects.toThrow(/payload must be an object/);

        const token = await generator.sign(
            {sub: 'user-1'},
            {privateKey: keyPair.privateKey, keyid: 'kid-1'},
        );
        await expect(generator.verify(token, {publicKey: rsaKeyPair.publicKey}))
            .rejects.toThrow(/Ed25519 public key/);
    });
});
