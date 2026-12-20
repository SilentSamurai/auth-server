import {JwksService} from '../../src/services/jwks.service';
import {CryptUtil} from '../../src/util/crypt.util';

describe('JwksService', () => {
    const keys = {
        RS256: CryptUtil.generateKeyPair('RS256'),
        ES256: CryptUtil.generateKeyPair('ES256'),
        EdDSA: CryptUtil.generateKeyPair('EdDSA'),
    };

    it('publishes RSA keys as RSA JWKs with the recorded algorithm', () => {
        const service = new JwksService(null as any);
        const jwk = service.pemToJwk(keys.RS256.publicKey, 'kid-rsa', 'RS256');

        expect(jwk).toMatchObject({
            kty: 'RSA',
            alg: 'RS256',
            use: 'sig',
            kid: 'kid-rsa',
        });
        expect(typeof jwk.n).toBe('string');
        expect(typeof jwk.e).toBe('string');
    });

    it('publishes ES256 keys as EC P-256 JWKs with the recorded algorithm', () => {
        const service = new JwksService(null as any);
        const jwk = service.pemToJwk(keys.ES256.publicKey, 'kid-ec', 'ES256');

        expect(jwk).toMatchObject({
            kty: 'EC',
            crv: 'P-256',
            alg: 'ES256',
            use: 'sig',
            kid: 'kid-ec',
        });
        expect(typeof jwk.x).toBe('string');
        expect(typeof jwk.y).toBe('string');
        expect(jwk).not.toHaveProperty('d');
    });

    it('publishes EdDSA keys as OKP Ed25519 JWKs with the recorded algorithm', () => {
        const service = new JwksService(null as any);
        const jwk = service.pemToJwk(keys.EdDSA.publicKey, 'kid-eddsa', 'EdDSA');

        expect(jwk).toMatchObject({
            kty: 'OKP',
            crv: 'Ed25519',
            alg: 'EdDSA',
            use: 'sig',
            kid: 'kid-eddsa',
        });
        expect(typeof jwk.x).toBe('string');
        expect(jwk).not.toHaveProperty('d');
    });

    it('publishes every active key of a tenant from the current key rows', async () => {
        const rows = [
            {publicKey: keys.RS256.publicKey, kid: 'kid-rsa', algorithm: 'RS256'},
            {publicKey: keys.ES256.publicKey, kid: 'kid-ec', algorithm: 'ES256'},
            {publicKey: keys.EdDSA.publicKey, kid: 'kid-eddsa', algorithm: 'EdDSA'},
        ];
        const repository = {
            find: jest.fn().mockResolvedValue(rows),
        };
        const service = new JwksService(repository as any);

        const result = await service.getJwks('tenant-1');

        expect(repository.find).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({tenantId: 'tenant-1'}),
            select: ['id', 'publicKey', 'kid', 'algorithm'],
        }));
        const body = JSON.parse(result.body);
        expect(body.keys).toHaveLength(3);
        expect(body.keys.map((key: any) => ({kid: key.kid, alg: key.alg, kty: key.kty}))).toEqual([
            {kid: 'kid-rsa', alg: 'RS256', kty: 'RSA'},
            {kid: 'kid-ec', alg: 'ES256', kty: 'EC'},
            {kid: 'kid-eddsa', alg: 'EdDSA', kty: 'OKP'},
        ]);
        expect(result.etag).toMatch(/^"[0-9a-f]{64}"$/);
    });
});
