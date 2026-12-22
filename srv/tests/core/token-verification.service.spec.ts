import {NotFoundException} from '@nestjs/common';
import {TokenVerificationService} from '../../src/core/token-verification.service';
import {SigningKeyProvider} from '../../src/core/token-abstraction';
import {RS256TokenGenerator} from '../../src/core/rs256-token-generator.service';
import {ES256TokenGenerator} from '../../src/core/es256-token-generator.service';
import {NodeCryptoJwsTokenGenerator} from '../../src/core/node-crypto-jws-token-generator.service';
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
 */
describe('TokenVerificationService', () => {
    const {privateKey, publicKey, algorithm} = CryptUtil.generateKeyPair();

    let signingKeyProvider: SigningKeyProvider;
    let rs256: RS256TokenGenerator;
    let service: TokenVerificationService;

    function base64urlEncode(input: string): string {
        return Buffer.from(input).toString('base64url');
    }

    /** Replace the JWT header with a modified one, keeping payload + signature */
    function withHeader(token: string, header: Record<string, unknown>): string {
        const parts = token.split('.');
        return `${base64urlEncode(JSON.stringify(header))}.${parts[1]}.${parts[2]}`;
    }

    beforeEach(() => {
        signingKeyProvider = {
            getPublicKeyByKid: jest.fn().mockResolvedValue({publicKey, algorithm}),
            getPrivateKey: jest.fn().mockResolvedValue(privateKey),
            getPublicKey: jest.fn().mockResolvedValue(publicKey),
            getSigningKeyWithKid: jest.fn().mockResolvedValue({privateKey, kid: 'test-kid', algorithm}),
            generateKeyPair: jest.fn().mockReturnValue({privateKey, publicKey, algorithm}),
        } as unknown as SigningKeyProvider;

        const config = {get: jest.fn(() => '1h')} as unknown as Environment;
        rs256 = new RS256TokenGenerator(config);
        service = new TokenVerificationService(
            signingKeyProvider,
            rs256,
            new ES256TokenGenerator(config),
            new NodeCryptoJwsTokenGenerator(config, 'Ed25519'),
            new NodeCryptoJwsTokenGenerator(config, 'EdDSA'),
            new NodeCryptoJwsTokenGenerator(config, 'ML-DSA-44'),
            new NodeCryptoJwsTokenGenerator(config, 'ML-DSA-65'),
            new NodeCryptoJwsTokenGenerator(config, 'ML-DSA-87'),
        );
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
        const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
        delete header.kid;

        await expect(service.verify(withHeader(token, header), 'tenant-1'))
            .rejects.toThrow(/kid and alg/);
    });

    it('should reject unsupported algorithms (e.g. "none")', async () => {
        const token = await rs256.sign({sub: 'user-1'}, {privateKey, keyid: 'test-kid'});
        const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
        header.alg = 'none';

        await expect(service.verify(withHeader(token, header), 'tenant-1'))
            .rejects.toThrow(/Unsupported token algorithm/);
    });

    it('should reject tokens whose alg does not match the key algorithm, before verifying', async () => {
        const verifySpy = jest.spyOn(rs256, 'verify');
        const token = await rs256.sign({sub: 'user-1'}, {privateKey, keyid: 'test-kid'});

        // Key is recorded under a different algorithm than the token header claims.
        // (ES256 is not yet in the registry, but the strict binding must still be
        // enforced against whatever the key record says.)
        (signingKeyProvider.getPublicKeyByKid as jest.Mock).mockResolvedValueOnce({
            publicKey,
            algorithm: 'ES256' as any,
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
});
