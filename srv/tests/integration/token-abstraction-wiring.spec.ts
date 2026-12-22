import {Test, TestingModule} from '@nestjs/testing';
import {
    ED25519_TOKEN_GENERATOR,
    EDDSA_TOKEN_GENERATOR,
    ES256_TOKEN_GENERATOR,
    ML_DSA_44_TOKEN_GENERATOR,
    ML_DSA_65_TOKEN_GENERATOR,
    ML_DSA_87_TOKEN_GENERATOR,
    RS256_TOKEN_GENERATOR,
    SIGNING_KEY_PROVIDER,
    TOKEN_SIGNING_SERVICE,
    TOKEN_VERIFICATION_SERVICE,
} from '../../src/core/token-abstraction';
import {RS256TokenGenerator} from '../../src/core/rs256-token-generator.service';
import {ES256TokenGenerator} from '../../src/core/es256-token-generator.service';
import {NodeCryptoJwsTokenGenerator} from '../../src/core/node-crypto-jws-token-generator.service';
import {RS256SigningKeyProvider} from '../../src/core/rs256-signing-key-provider.service';
import {TokenVerificationService} from '../../src/core/token-verification.service';
import {TokenSigningService} from '../../src/core/token-signing.service';
import {Environment} from '../../src/config/environment.service';
import {getRepositoryToken} from '@nestjs/typeorm';
import {TenantKey} from '../../src/entity/tenant-key.entity';

describe('Token Abstraction DI Wiring', () => {
    let module: TestingModule;

    beforeAll(async () => {
        const mockRepo = {
            findOne: jest.fn(),
            save: jest.fn(),
            create: jest.fn(),
        };

        const mockConfig = {
            get: jest.fn(() => 'test'),
        };

        module = await Test.createTestingModule({
            providers: [
                RS256TokenGenerator,
                ES256TokenGenerator,
                RS256SigningKeyProvider,
                TokenVerificationService,
                TokenSigningService,
                {
                    provide: RS256_TOKEN_GENERATOR,
                    useClass: RS256TokenGenerator,
                },
                {
                    provide: ES256_TOKEN_GENERATOR,
                    useClass: ES256TokenGenerator,
                },
                {
                    provide: ED25519_TOKEN_GENERATOR,
                    useFactory: (config: Environment) => new NodeCryptoJwsTokenGenerator(config, 'Ed25519'),
                    inject: [Environment],
                },
                {
                    provide: EDDSA_TOKEN_GENERATOR,
                    useFactory: (config: Environment) => new NodeCryptoJwsTokenGenerator(config, 'EdDSA'),
                    inject: [Environment],
                },
                {
                    provide: ML_DSA_44_TOKEN_GENERATOR,
                    useFactory: (config: Environment) => new NodeCryptoJwsTokenGenerator(config, 'ML-DSA-44'),
                    inject: [Environment],
                },
                {
                    provide: ML_DSA_65_TOKEN_GENERATOR,
                    useFactory: (config: Environment) => new NodeCryptoJwsTokenGenerator(config, 'ML-DSA-65'),
                    inject: [Environment],
                },
                {
                    provide: ML_DSA_87_TOKEN_GENERATOR,
                    useFactory: (config: Environment) => new NodeCryptoJwsTokenGenerator(config, 'ML-DSA-87'),
                    inject: [Environment],
                },
                {
                    provide: SIGNING_KEY_PROVIDER,
                    useClass: RS256SigningKeyProvider,
                },
                {
                    provide: TOKEN_VERIFICATION_SERVICE,
                    useClass: TokenVerificationService,
                },
                {
                    provide: TOKEN_SIGNING_SERVICE,
                    useClass: TokenSigningService,
                },
                {
                    provide: Environment,
                    useValue: mockConfig,
                },
                {
                    provide: getRepositoryToken(TenantKey),
                    useValue: mockRepo,
                },
            ],
        }).compile();
    });

    afterAll(async () => {
        await module.close();
    });

    it('should resolve RS256_TOKEN_GENERATOR as RS256TokenGenerator', () => {
        const tokenGenerator = module.get(RS256_TOKEN_GENERATOR);
        expect(tokenGenerator).toBeDefined();
        expect(tokenGenerator).toBeInstanceOf(RS256TokenGenerator);
    });

    it('should resolve ES256_TOKEN_GENERATOR as ES256TokenGenerator', () => {
        const tokenGenerator = module.get(ES256_TOKEN_GENERATOR);
        expect(tokenGenerator).toBeDefined();
        expect(tokenGenerator).toBeInstanceOf(ES256TokenGenerator);
    });

    it.each([
        {token: ED25519_TOKEN_GENERATOR, algorithm: 'Ed25519'},
        {token: EDDSA_TOKEN_GENERATOR, algorithm: 'EdDSA'},
        {token: ML_DSA_44_TOKEN_GENERATOR, algorithm: 'ML-DSA-44'},
        {token: ML_DSA_65_TOKEN_GENERATOR, algorithm: 'ML-DSA-65'},
        {token: ML_DSA_87_TOKEN_GENERATOR, algorithm: 'ML-DSA-87'},
    ])('should resolve the $algorithm generator as a NodeCryptoJwsTokenGenerator for $algorithm', ({token, algorithm}) => {
        const tokenGenerator = module.get(token);
        expect(tokenGenerator).toBeInstanceOf(NodeCryptoJwsTokenGenerator);
        expect(tokenGenerator.algorithm).toEqual(algorithm);
    });

    it('should resolve SIGNING_KEY_PROVIDER as RS256SigningKeyProvider', () => {
        const signingKeyProvider = module.get(SIGNING_KEY_PROVIDER);
        expect(signingKeyProvider).toBeDefined();
        expect(signingKeyProvider).toBeInstanceOf(RS256SigningKeyProvider);
    });

    it('should resolve TOKEN_VERIFICATION_SERVICE as TokenVerificationService', () => {
        const tokenVerificationService = module.get(TOKEN_VERIFICATION_SERVICE);
        expect(tokenVerificationService).toBeDefined();
        expect(tokenVerificationService).toBeInstanceOf(TokenVerificationService);
    });

    it('should resolve TOKEN_SIGNING_SERVICE as TokenSigningService', () => {
        const tokenSigningService = module.get(TOKEN_SIGNING_SERVICE);
        expect(tokenSigningService).toBeDefined();
        expect(tokenSigningService).toBeInstanceOf(TokenSigningService);
    });
});
