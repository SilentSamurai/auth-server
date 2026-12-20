import * as jwt from 'jsonwebtoken';
import {TokenSigningService} from '../../src/core/token-signing.service';
import {RS256TokenGenerator} from '../../src/core/rs256-token-generator.service';
import {ES256TokenGenerator} from '../../src/core/es256-token-generator.service';
import {EddsaTokenGenerator} from '../../src/core/eddsa-token-generator.service';
import {SigningKeyProvider, SigningKeyWithKid} from '../../src/core/token-abstraction';
import {Environment} from '../../src/config/environment.service';
import {CryptUtil} from '../../src/util/crypt.util';

const TEST_ISSUER = 'https://issuer.test.example.com';

function createConfig(): Environment {
    return {
        get: jest.fn((key: string, defaultValue?: any) => {
            if (key === 'TOKEN_EXPIRATION_TIME') return '1h';
            if (key === 'ISSUER') return TEST_ISSUER;
            return defaultValue ?? null;
        }),
    } as unknown as Environment;
}

function decodeHeader(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
}

function decodePayload(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf-8'));
}

describe('TokenSigningService', () => {
    const keys = {
        RS256: CryptUtil.generateKeyPair('RS256'),
        ES256: CryptUtil.generateKeyPair('ES256'),
        EdDSA: CryptUtil.generateKeyPair('EdDSA'),
    };

    const signingKeys: Record<string, SigningKeyWithKid> = {
        'tenant-rs256': {
            privateKey: keys.RS256.privateKey,
            kid: 'kid-rs256',
            algorithm: 'RS256',
        },
        'tenant-es256': {
            privateKey: keys.ES256.privateKey,
            kid: 'kid-es256',
            algorithm: 'ES256',
        },
        'tenant-eddsa': {
            privateKey: keys.EdDSA.privateKey,
            kid: 'kid-eddsa',
            algorithm: 'EdDSA',
        },
        'tenant-unsupported': {
            privateKey: keys.RS256.privateKey,
            kid: 'kid-bad',
            algorithm: 'ML-DSA-65' as any,
        },
    };

    let signingKeyProvider: SigningKeyProvider;
    let eddsaGenerator: EddsaTokenGenerator;
    let service: TokenSigningService;

    beforeEach(() => {
        signingKeyProvider = {
            getSigningKeyWithKid: jest.fn(async (tenantId: string) => {
                const key = signingKeys[tenantId];
                if (!key) throw new Error(`No signing key for ${tenantId}`);
                return key;
            }),
        } as unknown as SigningKeyProvider;

        const config = createConfig();
        eddsaGenerator = new EddsaTokenGenerator(config);
        service = new TokenSigningService(
            new RS256TokenGenerator(config),
            new ES256TokenGenerator(config),
            eddsaGenerator,
            signingKeyProvider,
        );
    });

    it('signs with RS256 using the key record kid and algorithm', async () => {
        const token = await service.signForTenant('tenant-rs256', {sub: 'user-1'}, {
            issuer: TEST_ISSUER,
        });

        const header = decodeHeader(token);
        expect(header).toMatchObject({alg: 'RS256', kid: 'kid-rs256'});

        const payload = decodePayload(token);
        expect(payload.iss).toEqual(TEST_ISSUER);
        expect(payload.exp).toEqual(payload.iat + 3600);

        const verified = jwt.verify(token, keys.RS256.publicKey, {algorithms: ['RS256']});
        expect(verified).toMatchObject({sub: 'user-1'});
        expect(signingKeyProvider.getSigningKeyWithKid).toHaveBeenCalledWith('tenant-rs256');
    });

    it('signs with ES256 using the key record kid and algorithm', async () => {
        const token = await service.signForTenant('tenant-es256', {sub: 'user-2'}, {
            issuer: TEST_ISSUER,
            expiresIn: 600,
        });

        const header = decodeHeader(token);
        expect(header).toMatchObject({alg: 'ES256', kid: 'kid-es256'});

        const payload = decodePayload(token);
        expect(payload.iss).toEqual(TEST_ISSUER);
        expect(payload.exp).toEqual(payload.iat + 600);

        const verified = jwt.verify(token, keys.ES256.publicKey, {algorithms: ['ES256']});
        expect(verified).toMatchObject({sub: 'user-2'});
    });

    it('signs with EdDSA through the Ed25519 generator', async () => {
        const token = await service.signForTenant('tenant-eddsa', {sub: 'user-3'}, {
            issuer: TEST_ISSUER,
        });

        const header = decodeHeader(token);
        expect(header).toMatchObject({alg: 'EdDSA', typ: 'JWT', kid: 'kid-eddsa'});

        const payload = decodePayload(token);
        expect(payload.iss).toEqual(TEST_ISSUER);
        expect(payload.exp).toEqual(payload.iat + 3600);

        const verified = await eddsaGenerator.verify(token, {
            publicKey: keys.EdDSA.publicKey,
            algorithms: ['EdDSA'] as any,
        });
        expect(verified).toMatchObject({sub: 'user-3'});
    });

    it('applies the configured default expiration and issuer when options omit them', async () => {
        for (const tenantId of ['tenant-rs256', 'tenant-es256', 'tenant-eddsa']) {
            const token = await service.signForTenant(tenantId, {sub: 'user-default'});
            const payload = decodePayload(token);
            expect(payload.iss).toEqual(TEST_ISSUER);
            expect(payload.exp).toEqual(payload.iat + 3600);
        }
    });

    it('rejects a key record whose algorithm is not wired for signing', async () => {
        await expect(service.signForTenant('tenant-unsupported', {sub: 'user-4'}))
            .rejects.toThrow(/Unsupported signing algorithm/);
    });

    it('rejects when no current key exists for the tenant', async () => {
        await expect(service.signForTenant('tenant-missing', {sub: 'user-5'}))
            .rejects.toThrow(/No signing key/);
    });
});
