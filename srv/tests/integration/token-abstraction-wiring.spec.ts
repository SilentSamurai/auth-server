import {Test, TestingModule} from '@nestjs/testing';
import {
    ES256_TOKEN_GENERATOR,
    RS256_TOKEN_GENERATOR,
    SIGNING_KEY_PROVIDER,
    SIGNING_TOKEN_GENERATORS,
    TOKEN_SIGNING_SERVICE,
    TOKEN_VERIFICATION_SERVICE,
} from '../../src/core/token-abstraction';
import {RS256TokenGenerator} from '../../src/core/rs256-token-generator.service';
import {ES256TokenGenerator} from '../../src/core/es256-token-generator.service';
import {NodeCryptoJwsTokenGenerator} from '../../src/core/node-crypto-jws-token-generator.service';
import {createSigningTokenGenerators} from '../../src/core/signing-token-generators';
import {SUPPORTED_SIGNING_ALGORITHMS} from '../../src/core/signing-algorithms';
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
                    provide: SIGNING_TOKEN_GENERATORS,
                    useFactory: createSigningTokenGenerators,
                    inject: [RS256_TOKEN_GENERATOR, ES256_TOKEN_GENERATOR, Environment],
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

    it('should resolve SIGNING_TOKEN_GENERATORS with a generator for every registered algorithm', () => {
        const generators = module.get(SIGNING_TOKEN_GENERATORS);
        expect(Object.keys(generators).sort()).toEqual([...SUPPORTED_SIGNING_ALGORITHMS].sort());
        expect(generators.RS256).toBe(module.get(RS256_TOKEN_GENERATOR));
        expect(generators.ES256).toBe(module.get(ES256_TOKEN_GENERATOR));
        for (const algorithm of ['EdDSA', 'ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'] as const) {
            expect(generators[algorithm]).toBeInstanceOf(NodeCryptoJwsTokenGenerator);
            expect((generators[algorithm] as NodeCryptoJwsTokenGenerator).algorithm).toEqual(algorithm);
        }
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
