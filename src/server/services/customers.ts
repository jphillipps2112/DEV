import { z } from "zod";
import { PaymentTerms, Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { UserFacingError } from "./errors";
import { checkbox, nameSchema, optionalEmail, optionalText } from "./validation";
import { checkLocation } from "./customer-locations";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "role">;

// Admin and Office staff work with customers; Shop Floor does not.
const CAN_USE = ["ADMIN", "OFFICE"] as const;

export const PAYMENT_TERMS_LABELS: Record<PaymentTerms, string> = {
  DUE_ON_RECEIPT: "Due on receipt",
  NET_15: "Net 15",
  NET_30: "Net 30",
  NET_45: "Net 45",
  NET_60: "Net 60",
};

const ADDRESS_FIELDS = ["Line1", "Line2", "City", "State", "PostalCode", "Country"] as const;

export const customerSchema = z
  .object({
    name: nameSchema,
    phone: optionalText(40),
    email: optionalEmail,
    website: optionalText(200),
    paymentTerms: z.enum(PaymentTerms, { error: "Choose payment terms." }),
    notes: optionalText(2000),
    billingLine1: optionalText(),
    billingLine2: optionalText(),
    billingCity: optionalText(100),
    billingState: optionalText(100),
    billingPostalCode: optionalText(20),
    billingCountry: optionalText(100),
    shippingSameAsBilling: checkbox,
    shippingLine1: optionalText(),
    shippingLine2: optionalText(),
    shippingCity: optionalText(100),
    shippingState: optionalText(100),
    shippingPostalCode: optionalText(20),
    shippingCountry: optionalText(100),
  })
  .transform(({ shippingSameAsBilling, ...c }) => {
    if (shippingSameAsBilling) {
      for (const f of ADDRESS_FIELDS) c[`shipping${f}`] = c[`billing${f}`];
    }
    return c;
  });

export type CustomerInput = z.input<typeof customerSchema>;

function duplicateName(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

export async function listCustomers(ctx: Ctx, opts: { search?: string; includeArchived?: boolean } = {}) {
  requireRole(ctx, ...CAN_USE);
  const search = opts.search?.trim();
  return tenantDb(ctx.companyId).customer.findMany({
    where: {
      ...(opts.includeArchived ? {} : { active: true }),
      ...(search ? { name: { contains: search, mode: "insensitive" as const } } : {}),
    },
    orderBy: { name: "asc" },
    take: 500,
    include: { contacts: { where: { isPrimary: true }, take: 1 } },
  });
}

export async function getCustomer(ctx: Ctx, id: string) {
  requireRole(ctx, ...CAN_USE);
  const customer = await tenantDb(ctx.companyId).customer.findFirst({
    where: { id },
    include: {
      contacts: { orderBy: [{ isPrimary: "desc" }, { name: "asc" }], include: { location: { select: { id: true, name: true } } } },
      locations: { orderBy: [{ isDefault: "desc" }, { name: "asc" }] },
    },
  });
  if (!customer) throw new UserFacingError("Customer not found.");
  return customer;
}

export async function createCustomer(ctx: Ctx, input: CustomerInput) {
  requireRole(ctx, ...CAN_USE);
  const { shippingLine1, shippingLine2, shippingCity, shippingState, shippingPostalCode, shippingCountry, ...data } = customerSchema.parse(input);
  const typed = { shippingLine1, shippingLine2, shippingCity, shippingState, shippingPostalCode, shippingCountry, ...data };
  try {
    // The shipping address (or billing, when there is none) becomes the customer's first location, "Main". The
    // customer record itself keeps only the billing address.
    const ship = Boolean(shippingLine1 || shippingCity);
    const from = ship ? "shipping" : "billing";
    return await tenantDb(ctx.companyId).$transaction(async (tx) => {
      const customer = await tx.customer.create({ data: { ...data, companyId: ctx.companyId } });
      await tx.customerLocation.create({
        data: {
          companyId: ctx.companyId,
          customerId: customer.id,
          name: "Main",
          isDefault: true,
          line1: typed[`${from}Line1`],
          line2: typed[`${from}Line2`],
          city: typed[`${from}City`],
          state: typed[`${from}State`],
          postalCode: typed[`${from}PostalCode`],
          country: typed[`${from}Country`],
        },
      });
      return customer;
    });
  } catch (e) {
    if (duplicateName(e)) throw new UserFacingError("A customer with that name already exists.");
    throw e;
  }
}

/** Ship-to addresses are kept as locations; the shipping fields are only read when the customer is made. */
export async function updateCustomer(ctx: Ctx, id: string, input: CustomerInput) {
  requireRole(ctx, ...CAN_USE);
  const { shippingLine1, shippingLine2, shippingCity, shippingState, shippingPostalCode, shippingCountry, ...data } = customerSchema.parse(input);
  void shippingLine1; void shippingLine2; void shippingCity; void shippingState; void shippingPostalCode; void shippingCountry;
  await getCustomer(ctx, id);
  try {
    return await tenantDb(ctx.companyId).customer.update({ where: { id }, data });
  } catch (e) {
    if (duplicateName(e)) throw new UserFacingError("A customer with that name already exists.");
    throw e;
  }
}

/** Archived customers are hidden from lists but kept for history. */
export async function setCustomerActive(ctx: Ctx, id: string, active: boolean) {
  requireRole(ctx, ...CAN_USE);
  await getCustomer(ctx, id);
  await tenantDb(ctx.companyId).customer.update({ where: { id }, data: { active } });
}

// ---- Contacts ----

export const contactSchema = z.object({
  name: nameSchema,
  title: optionalText(100),
  email: optionalEmail,
  phone: optionalText(40),
  isPrimary: checkbox,
  /** Where this person works; blank = not set (their quotes use the default location). */
  locationId: optionalText(40),
});

export type ContactInput = z.input<typeof contactSchema>;

export async function addContact(ctx: Ctx, customerId: string, input: ContactInput) {
  requireRole(ctx, ...CAN_USE);
  const data = contactSchema.parse(input);
  await getCustomer(ctx, customerId);
  const db = tenantDb(ctx.companyId);
  // A new contact works at the default location unless another is chosen.
  const locationId =
    (await checkLocation(db, customerId, data.locationId)) ??
    (await db.customerLocation.findFirst({ where: { customerId, isDefault: true }, select: { id: true } }))?.id ??
    null;
  return db.$transaction(async (tx) => {
    // The first contact is the primary one.
    const isPrimary = data.isPrimary || (await tx.contact.count({ where: { customerId } })) === 0;
    if (isPrimary) {
      await tx.contact.updateMany({ where: { customerId }, data: { isPrimary: false } });
    }
    return tx.contact.create({ data: { ...data, isPrimary, locationId, customerId, companyId: ctx.companyId } });
  });
}

export async function updateContact(ctx: Ctx, contactId: string, input: ContactInput) {
  requireRole(ctx, ...CAN_USE);
  const data = contactSchema.parse(input);
  const db = tenantDb(ctx.companyId);
  const existing = await db.contact.findFirst({ where: { id: contactId } });
  if (!existing) throw new UserFacingError("Contact not found.");
  data.locationId = await checkLocation(db, existing.customerId, data.locationId);
  return db.$transaction(async (tx) => {
    if (data.isPrimary) {
      await tx.contact.updateMany({
        where: { customerId: existing.customerId, id: { not: contactId } },
        data: { isPrimary: false },
      });
    }
    return tx.contact.update({ where: { id: contactId }, data });
  });
}

/** Makes this the customer's primary contact (the one new quotes start with). */
export async function setPrimaryContact(ctx: Ctx, contactId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const existing = await db.contact.findFirst({ where: { id: contactId } });
  if (!existing) throw new UserFacingError("Contact not found.");
  await db.$transaction(async (tx) => {
    await tx.contact.updateMany({ where: { customerId: existing.customerId }, data: { isPrimary: false } });
    await tx.contact.update({ where: { id: contactId }, data: { isPrimary: true } });
  });
}

export async function deleteContact(ctx: Ctx, contactId: string) {
  requireRole(ctx, ...CAN_USE);
  const db = tenantDb(ctx.companyId);
  const count = await db.$transaction(async (tx) => {
    // Quotes keep the contact's name (copied when chosen); only the link goes.
    await tx.quote.updateMany({ where: { contactId }, data: { contactId: null } });
    return (await tx.contact.deleteMany({ where: { id: contactId } })).count;
  });
  if (count === 0) throw new UserFacingError("Contact not found.");
}
