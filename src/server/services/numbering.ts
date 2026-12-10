import { Prisma } from "@/generated/prisma/client";

/**
 * Creates a record with the next per-company number (highest + 1, or `first`).
 * If two people create one at the same instant, the database's unique index
 * rejects the second; we then read the new highest number and try again.
 */
export async function withNextNumber<T>(
  highest: () => Promise<number | undefined>,
  first: number,
  create: (number: number) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const last = await highest();
    try {
      return await create(last === undefined ? first : last + 1);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
      throw e;
    }
  }
  throw new Error("Could not allocate the next number; please try again.");
}
