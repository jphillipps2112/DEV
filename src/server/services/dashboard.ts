import { Prisma } from "@/generated/prisma/client";
import { tenantDb } from "../db/tenant";
import { hasRole, requireRole } from "../auth/permissions";
import type { AuthContext } from "../auth/sessions";
import { listJobs } from "./jobs";
import { listQuotes } from "./quotes";
import { shopFloorQueue } from "./shop-floor";

type Ctx = Pick<AuthContext, "companyId" | "userId" | "userName" | "role">;

const DAY = 24 * 60 * 60 * 1000;
const todayUtc = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/**
 * The numbers and short lists on the home page. Everyone sees the shop's workload;
 * only Admin and Office see quotes and money.
 */
export async function getDashboard(ctx: Ctx, now = new Date()) {
  requireRole(ctx, "ADMIN", "OFFICE", "SHOP_FLOOR");
  const today = todayUtc(now);
  const weekOut = new Date(today.getTime() + 7 * DAY);

  const [jobs, queue] = await Promise.all([
    listJobs(ctx, { status: "ACTIVE" }),
    shopFloorQueue(ctx, undefined),
  ]);
  const making = jobs.filter(
    (j) => j.status === "OPEN" || j.status === "IN_PROGRESS",
  );
  const workload = {
    late: jobs.filter((j) => j.late),
    dueThisWeek: making.filter((j) => !j.late && j.dueDate < weekOut),
    inProgressCount: jobs.filter((j) => j.status === "IN_PROGRESS").length,
    openCount: making.length,
    stepsReady: queue.filter((i) => !i.waitingOn).length,
    stepsRunning: queue.filter((i) => i.status === "IN_PROGRESS").length,
  };
  if (!hasRole(ctx, "ADMIN", "OFFICE")) return { ...workload, office: null };

  const db = tenantDb(ctx.companyId);
  const monthStart = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1),
  );
  const [drafts, sent, openJobs, shippedLines, shippedThisMonthLines] =
    await Promise.all([
      listQuotes(ctx, { status: "DRAFT" }),
      listQuotes(ctx, { status: "SENT" }),
      db.job.findMany({
        where: { status: { in: ["OPEN", "IN_PROGRESS", "COMPLETE"] } },
        select: { id: true, quantity: true, unitPrice: true },
      }),
      db.shipmentLine.groupBy({
        by: ["jobId"],
        where: {
          job: { status: { in: ["OPEN", "IN_PROGRESS", "COMPLETE"] } },
          shipment: { status: "SHIPPED" },
        },
        _sum: { quantity: true },
      }),
      db.shipmentLine.findMany({
        where: {
          shipment: {
            status: "SHIPPED",
            shipDate: { gte: monthStart, lt: nextMonth(monthStart) },
          },
        },
        select: {
          quantity: true,
          shipmentId: true,
          job: { select: { unitPrice: true } },
        },
      }),
    ]);

  const shippedSoFar = new Map(
    shippedLines.map((r) => [r.jobId, r._sum.quantity ?? 0]),
  );
  // Open order value: what's still to ship on open jobs, at the agreed price.
  const openOrderValue = openJobs.reduce(
    (sum, j) =>
      sum.add(
        j.unitPrice.mul(
          Math.max(0, j.quantity - (shippedSoFar.get(j.id) ?? 0)),
        ),
      ),
    new Prisma.Decimal(0),
  );
  const shippedValue = shippedThisMonthLines.reduce(
    (sum, l) => sum.add(l.job.unitPrice.mul(l.quantity)),
    new Prisma.Decimal(0),
  );
  const sumValue = (qs: { value: string }[]) =>
    qs.reduce((s, q) => s.add(q.value), new Prisma.Decimal(0)).toFixed(2);

  return {
    ...workload,
    office: {
      readyToShip: jobs.filter((j) => j.status === "COMPLETE"),
      quotesAwaiting: [...sent].sort(
        (a, b) => (a.sentAt?.getTime() ?? 0) - (b.sentAt?.getTime() ?? 0),
      ),
      draftCount: drafts.length,
      draftValue: sumValue(drafts),
      sentValue: sumValue(sent),
      openOrderValue: openOrderValue.toFixed(2),
      shippedThisMonth: {
        value: shippedValue.toFixed(2),
        shipments: new Set(shippedThisMonthLines.map((l) => l.shipmentId)).size,
      },
    },
  };
}

/** First day of the next month. */
function nextMonth(monthStart: Date) {
  return new Date(
    Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1),
  );
}

export type Dashboard = Awaited<ReturnType<typeof getDashboard>>;
