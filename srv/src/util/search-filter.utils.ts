import {BadRequestException} from "@nestjs/common";
import {
    And,
    EntityMetadata,
    Equal,
    ILike,
    In,
    IsNull,
    LessThan,
    LessThanOrEqual,
    MoreThan,
    MoreThanOrEqual,
    Not,
} from "typeorm";
import {FindOperator} from "typeorm/find-options/FindOperator";

export class SearchFilter {
    label: string;
    field: string;
    operator: string;
    value: any;
}

export class SearchOrder {
    field: string;
    order: "asc" | "desc";
}

enum FilterRule {
    EQUALS = "equals",
    NOT_EQUALS = "notEquals",
    GREATER_THAN = "greaterThan",
    GREATER_THAN_OR_EQUALS = "greaterThanEqual",
    LESS_THAN = "lessThan",
    LESS_THAN_OR_EQUALS = "lessThanEquals",
    LIKE = "contains",
    NOT_LIKE = "nlike",
    IN = "in",
    NOT_IN = "nin",
    IS_NULL = "isnull",
    IS_NOT_NULL = "isnotnull",
    MATCHES = "matches",
}

export function getCondition(
    operator: string,
    value: any,
): FindOperator<any> {
    switch (operator) {
        case FilterRule.IS_NULL:
            return IsNull();
        case FilterRule.IS_NOT_NULL:
            return Not(IsNull());
        case FilterRule.EQUALS:
            return Equal(value);
        case FilterRule.NOT_EQUALS:
            return Not(value);
        case FilterRule.GREATER_THAN:
            return MoreThan(value);
        case FilterRule.GREATER_THAN_OR_EQUALS:
            return MoreThanOrEqual(value);
        case FilterRule.LESS_THAN:
            return LessThan(value);
        case FilterRule.LESS_THAN_OR_EQUALS:
            return LessThanOrEqual(value);
        case FilterRule.LIKE:
            return ILike(`%${value}%`);
        case FilterRule.NOT_LIKE:
            return Not(ILike(`%${value}%`));
        case FilterRule.IN: {
            let parsed = value;
            if (typeof parsed === "string") {
                parsed = parsed.split(",");
            }
            if (Array.isArray(parsed)) {
                return In(parsed);
            }
            throw new BadRequestException(`Invalid value for IN filter: ${value}`);
        }
        case FilterRule.NOT_IN: {
            let parsed = value;
            if (typeof parsed === "string") {
                parsed = parsed.split(",");
            }
            if (Array.isArray(parsed)) {
                return Not(In(parsed));
            }
            throw new BadRequestException(`Invalid value for NOT_IN filter: ${value}`);
        }
        case FilterRule.MATCHES: {
            if (typeof value !== "string") {
                throw new BadRequestException("MATCHES filter requires a string value");
            }
            const newValue = value.replace(/\*/g, "%");
            return ILike(newValue);
        }
        default:
            throw new BadRequestException(`Unknown filter operator: ${operator}`);
    }
}

const RELATIONS: Record<string, Record<string, string>> = {
    Users: {
        Tenants: "tenants",
        tenants: "tenants",
    },
    Tenants: {},
    TenantMembers: {},
    Roles: {
        Users: "users",
        Tenants: "tenant",
        tenant: "tenant",
    },
    Groups: {
        Tenants: "tenant",
    },
    Apps: {
        owner: "owner",
        roles: "roles",
        client: "client",
    },
    Clients: {
        tenant: "tenant",
    },
};

export function getRelations(entity: string, expand: string[]): Record<string, boolean> {
    const relations = RELATIONS[entity] || {};
    const result: Record<string, boolean> = {};
    for (const related of expand) {
        if (relations.hasOwnProperty(related)) {
            result[relations[related]] = true;
        }
    }
    return result;
}

/** Columns a list can be sorted by. A column of a related entity is written "relation/column". */
const SORTABLE_COLUMNS: Record<string, string[]> = {
    Users: ["id", "name", "email", "createdAt"],
    Tenants: ["id", "name", "domain", "allowSignUp", "signingAlgorithm", "createdAt"],
    TenantMembers: ["tenantId", "userId"],
    Roles: ["id", "name", "description", "removable", "createdAt", "tenant/name", "tenant/domain"],
    Groups: ["id", "name", "tenantId", "createdAt", "tenant/name", "tenant/domain"],
    Apps: ["id", "name", "description", "appUrl", "isPublic", "createdAt", "owner/name", "owner/domain"],
    Clients: ["id", "name", "clientId", "alias", "isPublic", "grantTypes", "createdAt", "tenant/name", "tenant/domain"],
};

/** Secrets are never a search criterion: matching rows would reveal parts of them. */
const UNSEARCHABLE_COLUMNS = new Set(["password", "clientSecrets"]);

/** Splits "relation/column"; the relation is given by its property name. */
function splitField(entity: string, field: string): { relation?: string; column: string } {
    const names = field.split("/").filter(n => n.length > 0);
    if (names.length === 1) {
        return {column: names[0]};
    }
    const relations = RELATIONS[entity] || {};
    if (names.length !== 2 || !relations.hasOwnProperty(names[0])) {
        throw new BadRequestException(`Unknown field: ${field}`);
    }
    return {relation: relations[names[0]], column: names[1]};
}

/**
 * The order of a page of rows: as asked, or the oldest first. The primary key always comes
 * last, so that rows which are equal otherwise keep their place and no page repeats or skips
 * one.
 */
export function buildOrder(entity: string, orderBy: SearchOrder[], metadata: EntityMetadata): Record<string, any> {
    const order: Record<string, any> = {};

    for (const item of orderBy) {
        if (typeof item?.field !== "string" || !["asc", "desc"].includes(item.order)) {
            throw new BadRequestException("orderBy needs a field and an order of asc or desc");
        }
        const {relation, column} = splitField(entity, item.field);
        if (!SORTABLE_COLUMNS[entity]?.includes(relation ? `${relation}/${column}` : column)) {
            throw new BadRequestException(`Cannot sort by field: ${item.field}`);
        }
        if (relation) {
            order[relation] = {...order[relation], [column]: item.order};
        } else {
            order[column] = item.order;
        }
    }

    if (orderBy.length === 0 && metadata.findColumnWithPropertyName("createdAt")) {
        order.createdAt = "asc";
    }
    for (const {propertyName} of metadata.primaryColumns) {
        order[propertyName] ??= "asc";
    }
    return order;
}

/** Every filter applies, also when several are about the same column. */
export function buildWhere(entity: string, filters: SearchFilter[], metadata: EntityMetadata): Record<string, any> {
    const where: Record<string, any> = {};

    for (const filter of filters) {
        if (typeof filter?.field !== "string") {
            throw new BadRequestException("A filter needs a field");
        }
        const {relation, column} = splitField(entity, filter.field);
        const target = relation
            ? metadata.findRelationWithPropertyPath(relation).inverseEntityMetadata
            : metadata;
        if (UNSEARCHABLE_COLUMNS.has(column) || !target.findColumnWithPropertyName(column)) {
            throw new BadRequestException(`Unknown field: ${filter.field}`);
        }

        const conditions = relation ? (where[relation] ??= {}) : where;
        const condition = getCondition(filter.operator, filter.value);
        conditions[column] = conditions[column] ? And(conditions[column], condition) : condition;
    }

    return where;
}
