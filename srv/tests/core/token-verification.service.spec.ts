import {NotFoundException} from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import {TokenVerificationService} from '../../src/core/token-verification.service';
import {SigningKeyProvider} from '../../src/core/token-abstraction';
import {RS256TokenGenerator} from '../../src/core/rs256-token-generator.service';
import {EddsaTokenGenerator} from '../../src/core/eddsa-token-generator.service';
import {Environment} from '../../src/config/environment.service';
import {CryptUtil} from '../../src/util/crypt.util';

/**
 * Unit tests for the algorithm-aware verification dispatch.
 *
 * Pins the security properties of TokenVerificationService:
 * - header must carry kid + alg
 * - alg must be a supported signing algorithm (no "none", no HS256, ...)
 * - alg MUST match the algorithm recorded on the referenced key
 * - verification happens with algorithms: [alg] so the JWT library cannot
 *   substitute a different algorithm
 * - EdDSA tokens are routed to the node:crypto Ed25519 verifier
 */
describe('TokenVerificationService', () => {
    const {privateKey, publicKey, algorithm} = CryptUtil.generateKeyPair();
    const eddsaKeyPair = CryptUtil.generateKeyPair('EdDSA');
    const es256KeyPair = CryptUtil.generateKeyPair('ES256');

    let signingKeyProvider: SigningKeyProvider;
    let rs256: RS256TokenGenerator;
    let eddsa: EddsaTokenGenerator;
    let service: TokenVerificationService;

    function base64urlEncode(input: string): string {
        return Buffer.from(input).toString('base64url');
    }

    /** Replace the JWT header with a modified one, keeping payload + signature */
    function withHeader(token: string, header: Record<string, unknown>): string {
        const parts = token.split('.');
        return `${base64urlEncode(JSON.stringify(header))}.${parts[1]}.${parts[2]}`;
    }

    function decodeHeader(token: string): Record<string, any> {
        return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
    }

    beforeEach(() => {
        signingKeyProvider = {
            getPublicKeyByKid: jest.fn().mockResolvedValue({publicKey, algorithm}),
            getPrivateKey: jest.fn().mockResolvedValue(privateKey),
            getPublicKey: jest.fn().mockResolvedValue(publicKey),
            getSigningKeyWithKid: jest.fn().mockResolvedValue({privateKey, kid: 'test-kid', algorithm}),
            generateKeyPair: jest.fn().mockReturnValue({privateKey, publicKey, algorithm}),
        } as unknown as SigningKeyProvider;

        const config = {
            get: jest.fn((key: string, defaultValue?: any) => {
                if (key === 'TOKEN_EXPIRATION_TIME') return '1h';
                if (key === 'ISSUER') return 'https://auth.test.example.com';
                return defaultValue ?? null;
            }),
        } as unknown as Environment;

        rs256 = new RS256TokenGenerator(config);
        eddsa = new EddsaTokenGenerator(config);
        service = new TokenVerificationService(signingKeyProvider, rs256, eddsa);
    });

    it('should verify a token whose alg matches the key algorithm', async () => {
        const payload = {sub: 'user-1', tenant_id: 'tenant-1'};
        const token = await rs256.sign(payload, {privateKey, keyid: 'test-kid'});

        const verified = await service.verify(token, 'tenant-1');

        expect(verified).toMatchObject(payload);
    });

    it('should pass algorithms: [alg] and the resolved public key to the verifier', async () => {
        const verifySpy = jest.spyOn(rs256, 'verify');
        const token = await rs256.sign({sub: 'user-1'}, {privateKey, keyid: 'test-kid'});

        await service.verify(token, 'tenant-1');

        expect(verifySpy).toHaveBeenCalledWith(token, expect.objectContaining({
            publicKey,
            algorithms: ['RS256'],
        }));
    });

    it('should reject tokens without kid or alg in the header', async () => {
        const token = await rs256.sign({sub: 'user-1'}, {privateKey, keyid: 'test-kid'});
        const header = decodeHeader(token);
        delete header.kid;

        await expect(service.verify(withHeader(token, header), 'tenant-1'))
            .rejects.toThrow(/kid and alg/);
    });

    it('should reject unsupported algorithms (e.g. "none")', async () => {
        const token = await rs256.sign({sub: 'user-1'}, {privateKey, keyid: 'test-kid'});
        const header = decodeHeader(token);
        header.alg = 'none';

        await expect(service.verify(withHeader(token, header), 'tenant-1'))
            .rejects.toThrow(/Unsupported token algorithm/);
    });

    it('should reject tokens whose alg does not match the key algorithm, before verifying', async () => {
        const verifySpy = jest.spyOn(rs256, 'verify');
        const token = await rs256.sign({sub: 'user-1'}, {privateKey, keyid: 'test-kid'});

        // Key is recorded under a different algorithm than the token header claims.
        (signingKeyProvider.getPublicKeyByKid as jest.Mock).mockResolvedValueOnce({
            publicKey,
            algorithm: 'ES256',
        });

        await expect(service.verify(token, 'tenant-1'))
            .rejects.toThrow(/does not match key algorithm/);

        // The signature must never be checked once the alg binding fails
        expect(verifySpy).not.toHaveBeenCalled();
    });

    it('should propagate unknown-kid errors from the key provider', async () => {
        (signingKeyProvider.getPublicKeyByKid as jest.Mock).mockRejectedValue(
            new NotFoundException('No active key found for kid test-kid'),
        );
        const token = await rs256.sign({sub: 'user-1'}, {privateKey, keyid: 'test-kid'});

        await expect(service.verify(token, 'tenant-1')).rejects.toBeInstanceOf(NotFoundException);
    });

    describe('ES256 dispatch', () => {
        beforeEach(() => {
            (signingKeyProvider.getPublicKeyByKid as jest.Mock).mockResolvedValue({
                publicKey: es256KeyPair.publicKey,
                algorithm: 'ES256',
            });
        });

        it('should verify an ES256 token through the jsonwebtoken generator with algorithms: [ES256]', async () => {
            const verifySpy = jest.spyOn(rs256, 'verify');
            const token = jwt.sign({sub: 'user-es256'}, es256KeyPair.privateKey, {
                algorithm: 'ES256',
                keyid: 'kid-es256',
            });

            const verified = await service.verify(token, 'tenant-1');

            expect(verified).toMatchObject({sub: 'user-es256'});
            expect(verifySpy).toHaveBeenCalledWith(token, expect.objectContaining({
                publicKey: es256KeyPair.publicKey,
                algorithms: ['ES256'],
            }));
        });

        it('should reject an ES256 token whose key record says RS256 before verifying', async () => {
            const verifySpy = jest.spyOn(rs256, 'verify');
            (signingKeyProvider.getPublicKeyByKid as jest.Mock).mockResolvedValue({
                publicKey: es256KeyPair.publicKey,
                algorithm: 'RS256',
            });
            const token = jwt.sign({sub: 'user-es256'}, es256KeyPair.privateKey, {
                algorithm: 'ES256',
                keyid: 'kid-es256',
            });

            await expect(service.verify(token, 'tenant-1'))
                .rejects.toThrow(/does not match key algorithm/);
            expect(verifySpy).not.toHaveBeenCalled();
        });
    });

    describe('EdDSA dispatch', () => {
        beforeEach(() => {
            (signingKeyProvider.getPublicKeyByKid as jest.Mock).mockResolvedValue({
                publicKey: eddsaKeyPair.publicKey,
                algorithm: 'EdDSA',
            });
        });

        it('should verify an EdDSA token through the Ed25519 generator', async () => {
            const payload = {sub: 'user-1', tenant_id: 'tenant-1'};
            const token = await eddsa.sign(payload, {
                privateKey: eddsaKeyPair.privateKey,
                keyid: 'eddsa-kid',
            });

            const verified = await service.verify(token, 'tenant-1');

            expect(verified).toMatchObject(payload);
            expect(decodeHeader(token)).toMatchObject({alg: 'EdDSA', kid: 'eddsa-kid'});
        });

        it('should pass algorithms: [EdDSA] and the resolved public key to the EdDSA verifier', async () => {
            const verifySpy = jest.spyOn(eddsa, 'verify');
            const token = await eddsa.sign({sub: 'user-1'}, {
                privateKey: eddsaKeyPair.privateKey,
                keyid: 'eddsa-kid',
            });

            await service.verify(token, 'tenant-1', {ignoreExpiration: true, clockTolerance: 30});

            expect(verifySpy).toHaveBeenCalledWith(token, expect.objectContaining({
                publicKey: eddsaKeyPair.publicKey,
                algorithms: ['EdDSA'] as any,
                ignoreExpiration: true,
                clockTolerance: 30,
            }));
        });

        it('should reject an EdDSA token whose key record says RS256 before verifying', async () => {
            const verifySpy = jest.spyOn(eddsa, 'verify');
            (signingKeyProvider.getPublicKeyByKid as jest.Mock).mockResolvedValue({
                publicKey: eddsaKeyPair.publicKey,
                algorithm: 'RS256',
            });
            const token = await eddsa.sign({sub: 'user-1'}, {
                privateKey: eddsaKeyPair.privateKey,
                keyid: 'eddsa-kid',
            });

            await expect(service.verify(token, 'tenant-1'))
                .rejects.toThrow(/does not match key algorithm/);
            expect(verifySpy).not.toHaveBeenCalled();
        });

        it('should reject an RS256 token whose key record says EdDSA before verifying', async () => {
            const verifySpy = jest.spyOn(rs256, 'verify');
            (signingKeyProvider.getPublicKeyByKid as jest.Mock).mockResolvedValue({
                publicKey: publicKey,
                algorithm: 'EdDSA',
            });
            const token = await rs256.sign({sub: 'user-1'}, {privateKey, keyid: 'test-kid'});

            await expect(service.verify(token, 'tenant-1'))
                .rejects.toThrow(/does not match key algorithm/);
            expect(verifySpy).not.toHaveBeenCalled();
        });

        it('should reject a tampered EdDSA header alg', async () => {
            const token = await eddsa.sign({sub: 'user-1'}, {
                privateKey: eddsaKeyPair.privateKey,
                keyid: 'eddsa-kid',
            });
            const header = decodeHeader(token);
            header.alg = 'RS256';

            await expect(service.verify(withHeader(token, header), 'tenant-1'))
                .rejects.toThrow(/does not match key algorithm/);
        });
    });
});
