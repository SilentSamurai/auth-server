import {Milestone1InitialSchema1800000000000} from "./1800000000000-milestone-1-initial-schema";
import {Milestone2AppsSubscriptions1800000000001} from "./1800000000001-milestone-2-apps-subscriptions";
import {Milestone3ClientsPkce1800000000002} from "./1800000000002-milestone-3-clients-pkce";
import {Milestone4RefreshSessionsConsents1800000000003} from "./1800000000003-milestone-4-refresh-sessions-consents";
import {
    Milestone5ResourceIndicatorsOnboarding1800000000004
} from "./1800000000004-milestone-5-resource-indicators-onboarding";
import {Milestone6AliasNotNullAndAppNamePerTenant1800000000005} from "./1800000000005-milestone-6-alias-not-null-app-name-per-tenant";
import {Milestone7WidenAuthCode1800000000006} from "./1800000000006-milestone-7-widen-auth-code";
import {TenantKeysSigningAlgorithm1800000000007} from "./1800000000007-tenant-keys-signing-algorithm";
import {TenantAndClientSigningAlgorithms1800000000008} from "./1800000000008-tenant-and-client-signing-algorithms";
import {RefreshTokenSubscriberTenant1800000000009} from "./1800000000009-refresh-token-subscriber-tenant";
import {CliClientForEveryTenant1800000000010} from "./1800000000010-cli-client-for-every-tenant";
import {FailedLogins1800000000011} from "./1800000000011-failed-logins";
import {DropAllowRefreshToken1800000000012} from "./1800000000012-drop-allow-refresh-token";

export const migrations = [
    Milestone1InitialSchema1800000000000,
    Milestone2AppsSubscriptions1800000000001,
    Milestone3ClientsPkce1800000000002,
    Milestone4RefreshSessionsConsents1800000000003,
    Milestone5ResourceIndicatorsOnboarding1800000000004,
    Milestone6AliasNotNullAndAppNamePerTenant1800000000005,
    Milestone7WidenAuthCode1800000000006,
    TenantKeysSigningAlgorithm1800000000007,
    TenantAndClientSigningAlgorithms1800000000008,
    RefreshTokenSubscriberTenant1800000000009,
    CliClientForEveryTenant1800000000010,
    FailedLogins1800000000011,
    DropAllowRefreshToken1800000000012,
];
