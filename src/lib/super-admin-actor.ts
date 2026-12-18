import prisma from "@/lib/prisma";
import { AsyncLocalStorage } from "node:async_hooks";
import { requireActiveFacilitySession } from "@/lib/session-guard";

export type ClaimedBackgroundActor = {
  id: string;
  username: string;
};

const maintenanceActor = new AsyncLocalStorage<ClaimedBackgroundActor>();

export function runWithMaintenanceActor<T>(actor: ClaimedBackgroundActor, run: () => Promise<T>): Promise<T> {
  return maintenanceActor.run(actor, run);
}

export async function resolveVerifiedSuperAdminActor(
  claimed?: ClaimedBackgroundActor,
): Promise<{ id: string; username: string } | null> {
  const internalActor = maintenanceActor.getStore();
  if (!claimed || !internalActor) {
    const session = await requireActiveFacilitySession();
    return session?.role_v2 === "SUPER_ADMIN" && (!claimed || (session.id === claimed.id && session.username === claimed.username))
      ? { id: session.id, username: session.username }
      : null;
  }
  if (claimed.id !== internalActor.id || claimed.username !== internalActor.username) return null;

  const account = await prisma.facility.findFirst({
    where: {
      id: claimed.id,
      username: claimed.username,
      role_v2: "SUPER_ADMIN",
      deleted_at: null,
    },
    select: { id: true, username: true },
  });
  return account;
}
