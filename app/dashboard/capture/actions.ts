"use server";

import { requireBrandScope } from "@/lib/session";

import { ObservationStatus } from "@/lib/generated/prisma/enums";
import { getPrisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";

function refresh() {
  revalidatePath("/dashboard/capture");
}

function content(formData: FormData) {
  const value = String(formData.get("content") ?? "").trim();
  if (!value) throw new Error("An observation needs content.");
  return value;
}

function brandId(formData: FormData) {
  const value = String(formData.get("brandId") ?? "").trim();
  if (!value) throw new Error("Pick a brand for this observation.");
  return value;
}

function targetBrand(form: FormData, allowed: { in: string[] } | undefined) {
  const id = brandId(form);
  if (allowed && !allowed.in.includes(id)) throw new Error("Brand inaccessible.");
  return id;
}

export async function createObservation(formData: FormData) {
  const allowed = await requireBrandScope("marketing");

  await getPrisma().observation.create({
    data: { brandId: targetBrand(formData, allowed), content: content(formData) },
  });
  refresh();
}

export async function updateObservation(
  observationId: string,
  formData: FormData,
) {
  const allowed = await requireBrandScope("marketing");

  const rawStatus = String(formData.get("status") ?? ObservationStatus.NEW);
  if (!Object.values(ObservationStatus).includes(rawStatus as ObservationStatus)) {
    throw new Error("Unknown observation status.");
  }

  await getPrisma().observation.update({
    where: { id: observationId, brandId: allowed },
    data: {
      brandId: targetBrand(formData, allowed),
      content: content(formData),
      status: rawStatus as ObservationStatus,
    },
  });
  refresh();
}

export async function setObservationStatus(
  observationId: string,
  status: ObservationStatus,
) {
  const allowed = await requireBrandScope("marketing");

  await getPrisma().observation.update({
    where: { id: observationId, brandId: allowed },
    data: { status },
  });
  refresh();
}

export async function archiveObservation(observationId: string) {
  await setObservationStatus(observationId, ObservationStatus.ARCHIVED);
}

export async function restoreObservation(observationId: string) {
  await setObservationStatus(observationId, ObservationStatus.NEW);
}

export async function deleteObservation(observationId: string) {
  const allowed = await requireBrandScope("marketing");

  await getPrisma().observation.delete({ where: { id: observationId, brandId: allowed } });
  refresh();
}
