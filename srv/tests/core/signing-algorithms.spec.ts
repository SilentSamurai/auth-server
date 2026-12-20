import {
    DEFAULT_SIGNING_ALGORITHM,
    isSigningAlgorithm,
    resolveConfiguredSigningAlgorithm,
    SUPPORTED_SIGNING_ALGORITHMS,
} from '../../src/core/signing-algorithms';

describe('signing-algorithms registry', () => {
    const originalAlgorithm = process.env.TOKEN_SIGNING_ALGORITHM;

    afterEach(() => {
        if (originalAlgorithm !== undefined) {
            process.env.TOKEN_SIGNING_ALGORITHM = originalAlgorithm;
        } else {
            delete process.env.TOKEN_SIGNING_ALGORITHM;
        }
    });

    it('lists RS256, ES256 and EdDSA with RS256 as the default', () => {
        expect(SUPPORTED_SIGNING_ALGORITHMS).toEqual(['RS256', 'ES256', 'EdDSA']);
        expect(DEFAULT_SIGNING_ALGORITHM).toEqual('RS256');
    });

    it('accepts only registered algorithm names', () => {
        expect(isSigningAlgorithm('RS256')).toBe(true);
        expect(isSigningAlgorithm('ES256')).toBe(true);
        expect(isSigningAlgorithm('EdDSA')).toBe(true);

        for (const unsupported of ['HS256', 'PS256', 'none', 'ML-DSA-65', '', null, undefined, 123]) {
            expect(isSigningAlgorithm(unsupported)).toBe(false);
        }
    });

    it('resolves TOKEN_SIGNING_ALGORITHM with RS256 as the default', () => {
        delete process.env.TOKEN_SIGNING_ALGORITHM;
        expect(resolveConfiguredSigningAlgorithm()).toEqual('RS256');

        process.env.TOKEN_SIGNING_ALGORITHM = 'ES256';
        expect(resolveConfiguredSigningAlgorithm()).toEqual('ES256');

        process.env.TOKEN_SIGNING_ALGORITHM = 'EdDSA';
        expect(resolveConfiguredSigningAlgorithm()).toEqual('EdDSA');
    });

    it('rejects an unsupported TOKEN_SIGNING_ALGORITHM instead of falling back', () => {
        process.env.TOKEN_SIGNING_ALGORITHM = 'HS256';
        expect(() => resolveConfiguredSigningAlgorithm()).toThrow(/Unsupported TOKEN_SIGNING_ALGORITHM/);

        process.env.TOKEN_SIGNING_ALGORITHM = 'ML-DSA-65';
        expect(() => resolveConfiguredSigningAlgorithm()).toThrow(/Unsupported TOKEN_SIGNING_ALGORITHM/);
    });
});
