import {DiscoveryService} from '../../src/services/discovery.service';

function signingAlgorithms(): string[] {
    const service = new DiscoveryService();
    const {body} = service.buildDocument('https://auth.example.com', 'tenant.example.com');
    return JSON.parse(body).id_token_signing_alg_values_supported;
}

describe('DiscoveryService signing algorithms', () => {
    const original = process.env.ID_TOKEN_SIGNING_ALG_VALUES_SUPPORTED;

    afterEach(() => {
        if (original === undefined) {
            delete process.env.ID_TOKEN_SIGNING_ALG_VALUES_SUPPORTED;
        } else {
            process.env.ID_TOKEN_SIGNING_ALG_VALUES_SUPPORTED = original;
        }
    });

    it('defaults to RS256', () => {
        delete process.env.ID_TOKEN_SIGNING_ALG_VALUES_SUPPORTED;
        expect(signingAlgorithms()).toEqual(['RS256']);
    });

    it('advertises configured registered algorithms', () => {
        process.env.ID_TOKEN_SIGNING_ALG_VALUES_SUPPORTED = 'RS256, ES256 ,EdDSA';
        expect(signingAlgorithms()).toEqual(['RS256', 'ES256', 'EdDSA']);
    });

    it('advertises only algorithms in the signing registry', () => {
        process.env.ID_TOKEN_SIGNING_ALG_VALUES_SUPPORTED = 'RS256,HS256,none,PS256,ML-DSA-65,ES256';
        expect(signingAlgorithms()).toEqual(['RS256', 'ES256']);
    });
});
