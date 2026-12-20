import {Test, TestingModule} from '@nestjs/testing';
import {
    EDDSA_TOKEN_GENERATOR,
    ES256_TOKEN_GENERATOR,
    RS256_TOKEN_GENERATOR,
    SIGNING_KEY_PROVIDER,
    TOKEN_SIGNING_SERVICE,
    TOKEN_VERIFICATION_SERVICE,
} from '../../src/core/token-abstraction';
import {RS256TokenGenerator} from '../../src/core/rs256-token-generator.service';
import {ES256TokenGenerator} from '../../src/core/es256-token-generator.service';
import {EddsaTokenGenerator} from '../../src/core/eddsa-token-generator.service';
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
                EddsaTokenGenerator,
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
                    provide: EDDSA_TOKEN_GENERATOR,
                    useClass: EddsaTokenGenerator,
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

    it('should resolve EDDSA_TOKEN_GENERATOR as EddsaTokenGenerator', () => {
        const tokenGenerator = module.get(EDDSA_TOKEN_GENERATOR);
        expect(tokenGenerator).toBeDefined();
        expect(tokenGenerator).toBeInstanceOf(EddsaTokenGenerator);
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
