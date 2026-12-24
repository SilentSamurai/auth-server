import * as yup from "yup";
import {SELECTABLE_SIGNING_ALGORITHMS, SUPPORTED_SIGNING_ALGORITHMS} from "../core/signing-algorithms";

// A host name (RFC 1123 §2.1): labels of letters, digits and hyphens, separated by dots
const HOST_NAME_REGEXP = /^(?!.{254})[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * The domain of a new tenant. It becomes part of the issuer URL ({base}/{domain}), which clients compare character by
 * character (OpenID Connect Discovery §4.3), so upper case is refused rather than treated as the same domain.
 */
export const TenantDomainSchema = yup.string()
    .required("Domain is required")
    .matches(HOST_NAME_REGEXP, "Domain must be a valid host name in lower case, for example acme.example.com");

export const CreateTenantSchema = yup.object().shape({
    name: yup.string().required("Name is required").max(20),
    domain: TenantDomainSchema.max(100),
});

export const UpdateTenantSchema = yup.object().shape({
    name: yup.string().max(128),
    allowSignUp: yup.boolean(),
});

/**
 * Optional body of PUT /api/admin/tenant/:tenantId/keys.
 * `algorithm` selects the access-token algorithm of the new key set and becomes
 * the tenant's stored signing algorithm; omitted, the stored algorithm is kept.
 * The tenant always keeps a current RS256 key as well (default ID token algorithm).
 */
export const RotateTenantKeysSchema = yup.object().shape({
    algorithm: yup.string().strict(true).oneOf(
        [...SUPPORTED_SIGNING_ALGORITHMS],
        `algorithm must be one of: ${SELECTABLE_SIGNING_ALGORITHMS.join(", ")}`,
    ),
});

export const CreateTenantV1Schema = yup.object().shape({
    name: yup.string().max(20).required(),
});

/** Members to add. Removing uses MemberOperationSchema, so that a member with an odd email can still be removed. */
export const AddMembersSchema = yup.object().shape({
    emails: yup.array()
        .of(yup.string().required("Email is required").email("${value} is not a valid email address").max(128))
        .required("Email is required")
        .min(1, "Email is required")
        .max(100, "At most 100 people can be added at once"),
    // The roles that all of them get, by name
    roles: yup.array().of(yup.string().required().max(100)),
});

export const MemberOperationSchema = yup.object().shape({
    emails: yup.array().of(yup.string().max(128)),
});

export const MemberOperationsSchema = yup.object().shape({
    tenantId: yup.string().required("TenantId is required"),
    email: yup.string().required("Email is required").max(128),
});

export const OperatingRoleSchema = yup.object().shape({
    roles: yup.array().of(yup.string().required().max(100)).required(),
});
