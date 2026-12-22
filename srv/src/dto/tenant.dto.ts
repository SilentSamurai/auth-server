import * as yup from "yup";
import {SELECTABLE_SIGNING_ALGORITHMS, SUPPORTED_SIGNING_ALGORITHMS} from "../core/signing-algorithms";

export const CreateTenantSchema = yup.object().shape({
    name: yup.string().required("Name is required").max(20),
    domain: yup.string().required("Domain is required").max(100),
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
