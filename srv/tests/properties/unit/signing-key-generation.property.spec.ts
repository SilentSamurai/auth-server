import * as fc from 'fast-check';
import {RS256SigningKeyProvider} from '../../../src/core/rs256-signing-key-provider.service';
import {TenantKey} from '../../../src/entity/tenant-key.entity';
import {JwtService} from '@nestjs/jwt';
import {Repository} from 'typeorm';

describe('RS256SigningKeyProvider key generation', () => {
    let provider: RS256SigningKeyProvider;

    beforeAll(() => {
        provider = new RS256SigningKeyProvider({} as Repository<TenantKey>);
    });

    it('should produce valid RSA 2048-bit PEM keys', async () => {
        await fc.assert(
            fc.asyncProperty(fc.integer(), async () => {
                const {privateKey, publicKey, algorithm} = provider.generateKeyPair();

                expect(algorithm).toEqual('RS256');
                expect(privateKey).toContain('-----BEGIN PRIVATE KEY-----');
                expect(publicKey).toContain('-----BEGIN PUBLIC KEY-----');

                // Verify they can actually sign and verify
                const jwtService = new JwtService({
                    signOptions: {algorithm: 'RS256'}
                });
                const payload = {test: 'data'};
                const token = jwtService.sign(payload, {privateKey});
                const verified = jwtService.verify(token, {publicKey});

                expect(verified).toMatchObject(payload);
            }),
            {numRuns: 100}
        );
    });
});
