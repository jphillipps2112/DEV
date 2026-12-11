import { z } from "zod";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { checkbox, nameSchema, optionalText } from "./validation";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;
type Db = ReturnType<typeof tenantDb>;
type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

const CAN_USE = ["ADMIN", "OFFICE"] as const;

/**
 * A customer's locations are the places it works from and ships to ("Main plant", "Dock 4").
 * Exactly one is the default: new sales orders and shipments ship there unless told otherwise.
 * Each contact can belong to one location; a quote's contact fills in that location's address.
 */
export const locationSchema = z.object({
  name: nameSchema,
  line1: optionalText(),
  line2: optionalText(),
  city: optionalText(100),
  state: optionalText(100),
  postalCode: optionalText(20),
  country: optionalText(100),
});

export type LocationInput = z.input<typeof locationSchema>;

export type Address = {
  name: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
};

/** One line of the address, e.g. "Dayton, OH 45402", for lists and pickers. */
export function addressSummary(a: Partial<Address>): string {
  const cityLine = [a.city, [a.state, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [a.line1, cityLine].filter(Boolean).join(", ");
}

async function getCustomerFor(db: Db | Tx, customerId: string) {
  const c = await db.customer.findFirst({ where: { id: customerId } });
  if (!c) throw new UserFacingError("Customer not found.");
  return c;
}

export async function listLocations(ctx: Ctx, customerId: string) {
  requireRole(ctx, ...CAN_USE);
  return tenantDb(ctx.companyId).customerLocation.findMany({
    where: { customerId },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    include: { _count: { select: { contacts: true } } },
  });
}

/**
 * The default ship-to address. Customers made before locations existed, or whose default was never
 * set, fall back to their shipping address and then their billing address.
 */
export async function defaultShipTo(db: Db | Tx, customerId: string): Promise<Address> {
  const customer = await getCustomerFor(db, customerId);
  const loc = await db.customerLocation.findFirst({ where: { customerId, isDefault: true } });
  if (loc && (loc.line1 || loc.city)) {
    return { name: customer.name, line1: loc.line1, line2: loc.line2, city: loc.city, state: loc.state, postalCode: loc.postalCode, country: loc.country };
  }
  const ship = Boolean(customer.shippingLine1 || customer.shippingCity);
  return {
    name: customer.name,
    line1: ship ? customer.shippingLine1 : customer.billingLine1,
    line2: ship ? customer.shippingLine2 : customer.billingLine2,
    city: ship ? customer.shippingCity : customer.billingCity,
    state: ship ? customer.shippingState : customer.billingState,
    postalCode: ship ? customer.shippingPostalCode : customer.billingPostalCode,
    country: ship ? customer.shippingCountry : customer.billingCountry,
  };
}

/** The address a contact's work goes to: their location, or the customer's default. */
export async function addressForContact(db: Db | Tx, customerId: string, contactLocationId: string | null): Promise<Address> {
  if (contactLocationId) {
    const loc = await db.customerLocation.findFirst({ where: { id: contactLocationId, customerId } });
    if (loc) {
      const customer = await getCustomerFor(db, customerId);
      return { name: customer.name, line1: loc.line1, line2: loc.line2, city: loc.city, state: loc.state, postalCode: loc.postalCode, country: loc.country };
    }
  }
  return defaultShipTo(db, customerId);
}

export async function addLocation(ctx: Ctx, customerId: string, input: LocationInput & { isDefault?: unknown }) {
  requireRole(ctx, ...CAN_USE);
  const data = locationSchema.parse(input);
  const makeDefault = checkbox.parse(input.isDefault);
  const db = tenantDb(ctx.companyId);
  await getCustomerFor(db, customerId);
  return db.$transaction(async (tx) => {
    const hasDefault = await tx.customerLocation.count({ where: { customerId, isDefault: true } });
    const isDefault = makeDefault || hasDefault === 0;
    if (isDefault) await tx.customerLocation.updateMany({ where: { customerId }, data: { isDefault: false } });
    return tx.customerLocation.create({ data: { ...data, isDefault, customerId, companyId: ctx.companyId } });
  });
}

async function getLocation(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const loc = await tenantDb(ctx.companyId).customerLocation.findFirst({ where: { id } });
  if (!loc) throw new UserFacingError("Location not found.");
  return loc;
}

export async function updateLocation(ctx: Ctx, id: string, input: LocationInput) {
  const data = locationSchema.parse(input);
  await getLocation(ctx, id);
  return tenantDb(ctx.companyId).customerLocation.update({ where: { id }, data });
}

/** Makes this the customer's default ship-to location (the old default stays as a location). */
export async function setDefaultLocation(ctx: Ctx, id: string) {
  const loc = await getLocation(ctx, id);
  await tenantDb(ctx.companyId).$transaction(async (tx) => {
    await tx.customerLocation.updateMany({ where: { customerId: loc.customerId }, data: { isDefault: false } });
    await tx.customerLocation.update({ where: { id }, data: { isDefault: true } });
  });
}

/** Only an empty, non-default location can be removed. Quotes and orders keep their own copy of the address. */
export async function removeLocation(ctx: Ctx, id: string) {
  const loc = await getLocation(ctx, id);
  if (loc.isDefault) throw new UserFacingError("This is the default location. Make another location the default first.");
  const db = tenantDb(ctx.companyId);
  const contacts = await db.contact.count({ where: { locationId: id } });
  if (contacts > 0) {
    throw new UserFacingError(`${contacts} contact${contacts === 1 ? " works" : "s work"} at ${loc.name}. Move them to another location first.`);
  }
  await db.customerLocation.deleteMany({ where: { id } });
}

/** Checks a location id from a form belongs to this customer; blank = none. */
export async function checkLocation(db: Db | Tx, customerId: string, locationId: string | null | undefined) {
  if (!locationId) return null;
  const loc = await db.customerLocation.findFirst({ where: { id: locationId, customerId } });
  if (!loc) throw new UserFacingError("That location belongs to a different customer.");
  return loc.id;
}
