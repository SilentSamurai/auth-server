import * as jwt from 'jsonwebtoken';
import {CryptUtil} from '../../src/util/crypt.util';
import {EddsaTokenGenerator} from '../../src/core/eddsa-token-generator.service';
import {Environment} from '../../src/config/environment.service';
import * as otpGenerator from 'otp-generator';

describe('CryptUtil', () => {
    describe('generateKeyPair', () => {
        it('should generate an RSA key pair', () => {
            const keyPair = CryptUtil.generateKeyPair();
            expect(keyPair).toHaveProperty('publicKey');
            expect(keyPair).toHaveProperty('privateKey');
            expect(typeof keyPair.publicKey).toBe('string');
            expect(typeof keyPair.privateKey).toBe('string');
        });

        it('should tag generated key pairs with the RS256 algorithm', () => {
            const keyPair = CryptUtil.generateKeyPair();
            expect(keyPair.algorithm).toBe('RS256');
        });

        it('should generate an ES256 P-256 key pair that signs and verifies JWTs', async () => {
            const keyPair = CryptUtil.generateKeyPair('ES256');
            expect(keyPair.algorithm).toBe('ES256');
            expect(keyPair.privateKey).toContain('-----BEGIN PRIVATE KEY-----');
            expect(keyPair.publicKey).toContain('-----BEGIN PUBLIC KEY-----');

            const token = jwt.sign({sub: 'user-1'}, keyPair.privateKey, {
                algorithm: 'ES256',
                keyid: 'kid-es256',
            });
            const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf-8'));
            expect(header).toMatchObject({alg: 'ES256', kid: 'kid-es256'});

            const verified = jwt.verify(token, keyPair.publicKey, {algorithms: ['ES256']});
            expect(verified).toMatchObject({sub: 'user-1'});
        });

        it('should generate an EdDSA Ed25519 key pair that signs and verifies JWTs', async () => {
            const keyPair = CryptUtil.generateKeyPair('EdDSA');
            expect(keyPair.algorithm).toBe('EdDSA');
            expect(keyPair.privateKey).toContain('-----BEGIN PRIVATE KEY-----');
            expect(keyPair.publicKey).toContain('-----BEGIN PUBLIC KEY-----');

            const generator = new EddsaTokenGenerator({
                get: jest.fn((key: string, defaultValue?: any) =>
                    key === 'TOKEN_EXPIRATION_TIME' ? '1h' : defaultValue ?? null),
            } as unknown as Environment);
            const token = await generator.sign(
                {sub: 'user-1'},
                {privateKey: keyPair.privateKey, keyid: 'kid-eddsa'},
            );
            const verified = await generator.verify(token, {
                publicKey: keyPair.publicKey,
                algorithms: ['EdDSA'] as any,
            });
            expect(verified).toMatchObject({sub: 'user-1'});
        });

        it('should reject unsupported algorithms', () => {
            expect(() =>
                CryptUtil.generateKeyPair('ML-DSA-65' as any),
            ).toThrow(/Unsupported signing algorithm/);
            expect(() =>
                CryptUtil.generateKeyPair('HS256' as any),
            ).toThrow(/Unsupported signing algorithm/);
        });
    });

    describe('generateCodeVerifier', () => {
        it('should generate a code verifier of given length', () => {
            const verifier = CryptUtil.generateCodeVerifier(32);
            expect(typeof verifier).toBe('string');
            expect(verifier.length).toBe(32);
        });
    });

    describe('generateCodeChallenge', () => {
        it('should return S256 code challenge', () => {
            const verifier = 'testverifier';
            const challenge = CryptUtil.generateCodeChallenge(verifier, 'S256');
            expect(typeof challenge).toBe('string');
            expect(challenge.length).toBeGreaterThan(0);
        });
        it('should return verifier for unknown method', () => {
            const verifier = 'testverifier';
            const challenge = CryptUtil.generateCodeChallenge(verifier, 'plain');
            expect(challenge).toBe(verifier);
        });
    });

    describe('generateRandomString', () => {
        it('should generate a random string of given length', () => {
            const str = CryptUtil.generateRandomString(10);
            expect(typeof str).toBe('string');
            expect(str.length).toBe(10);
        });
    });

    describe('generateOTP', () => {
        it('should generate an OTP of given length', () => {
            jest.spyOn(otpGenerator, 'generate').mockReturnValue('123456');
            const otp = CryptUtil.generateOTP(6);
            expect(otp).toBe('123456');
        });
    });
});
