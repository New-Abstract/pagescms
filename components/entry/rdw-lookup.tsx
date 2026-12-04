"use client";

/**
 * Webstudio: fill in car details from the Dutch licence plate (RDW open
 * data, free, no AI, no key). A field with `rdw: kenteken` gets a button
 * "Zoek op kenteken"; fields next to it with `rdw: merk`, `rdw: bouwjaar`
 * etc. are filled. Only empty fields are filled: what the client typed
 * themselves always wins, and everything stays changeable afterwards.
 *
 * The browser asks RDW directly (opendata.rdw.nl allows that), so it costs
 * nothing on our side.
 */

import { createContext, useContext, useState } from "react";
import { useFormContext } from "react-hook-form";
import { Loader, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import type { Field } from "@/types/field";

/** The top-level fields of the form, so the button knows what to fill. */
export const RdwFieldsContext = createContext<Field[]>([]);

const RDW = "https://opendata.rdw.nl/resource";
const VEHICLES = `${RDW}/m9d7-ebf2.json`;
const FUEL = `${RDW}/8ys7-d773.json`;

export const normalizePlate = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

const ymd = (value?: string) =>
  value && /^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : undefined;
const nice = (value?: string) =>
  value ? value.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (letter) => letter.toUpperCase()) : undefined;

/** RDW answers turned into our fixed `rdw` names. */
export const rdwValues = (vehicle: any, fuel: any): Record<string, string | number | undefined> => {
  const number = (value: unknown) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  };
  const kw = number(fuel?.nettomaximumvermogen);
  return {
    merk: nice(vehicle?.merk),
    model: nice(vehicle?.handelsbenaming),
    bouwjaar: number(String(vehicle?.datum_eerste_toelating ?? "").slice(0, 4)),
    brandstof: nice(fuel?.brandstof_omschrijving),
    kleur: nice(vehicle?.eerste_kleur && vehicle.eerste_kleur !== "Niet geregistreerd" ? vehicle.eerste_kleur : undefined),
    carrosserie: nice(vehicle?.inrichting),
    deuren: number(vehicle?.aantal_deuren),
    zitplaatsen: number(vehicle?.aantal_zitplaatsen),
    apk: ymd(vehicle?.vervaldatum_apk),
    // RDW gives kW; people in the Netherlands read pk.
    vermogen: kw ? Math.round(kw * 1.362) : undefined,
    cilinderinhoud: number(vehicle?.cilinderinhoud),
    gewicht: number(vehicle?.massa_ledig_voertuig),
  };
};

/** Fit a value to the field it goes into; undefined when it doesn't fit. */
const fitTo = (field: any, value: string | number) => {
  if (field.type === "number") return typeof value === "number" ? value : Number.isFinite(Number(value)) ? Number(value) : undefined;
  if (field.type === "select") {
    const options: any[] = Array.isArray(field.options?.values) ? field.options.values : [];
    const wanted = String(value).toLowerCase();
    const match = options
      .map((option) => (typeof option === "object" && option !== null ? String(option.value ?? option.name ?? "") : String(option)))
      .find((option) => option.toLowerCase() === wanted || option.toLowerCase().startsWith(wanted));
    return match;
  }
  if (field.type === "date") return typeof value === "string" ? value : undefined;
  if (field.type === "string" || field.type === "text") return String(value);
  return undefined;
};

const isEmpty = (value: unknown) => value == null || value === "" || (Array.isArray(value) && value.length === 0);

export function RdwLookup({ fieldName }: { fieldName: string }) {
  const fields = useContext(RdwFieldsContext);
  const { getValues, setValue } = useFormContext();
  const [busy, setBusy] = useState(false);

  // Only top-level fields: the plate and the details sit side by side.
  if (fieldName.includes(".")) return null;
  const targets = fields.filter((field: any) => field?.rdw && field.rdw !== "kenteken" && !field.hidden && !field.readonly && !field.list);
  if (targets.length === 0) return null;

  const lookup = async () => {
    const plate = normalizePlate(String(getValues(fieldName) ?? ""));
    if (plate.length < 4 || plate.length > 8) {
      toast.error(t("Type the licence plate first."));
      return;
    }
    setBusy(true);
    try {
      const query = `?kenteken=${encodeURIComponent(plate)}`;
      const [vehicles, fuels] = await Promise.all([
        fetch(`${VEHICLES}${query}`).then((response) => (response.ok ? response.json() : [])),
        fetch(`${FUEL}${query}`).then((response) => (response.ok ? response.json() : [])).catch(() => []),
      ]);
      const vehicle = Array.isArray(vehicles) ? vehicles[0] : null;
      if (!vehicle) {
        toast.error(t("This licence plate was not found. Fill in the details yourself."));
        return;
      }
      // A plate is written in capitals (gz-878-r becomes GZ-878-R).
      const typed = String(getValues(fieldName) ?? "");
      if (typed !== typed.toUpperCase()) setValue(fieldName, typed.toUpperCase(), { shouldDirty: true });
      const found = rdwValues(vehicle, Array.isArray(fuels) ? fuels[0] : null);
      let filled = 0;
      let kept = 0;
      for (const field of targets as any[]) {
        const raw = found[field.rdw];
        if (raw === undefined) continue;
        const value = fitTo(field, raw);
        if (value === undefined) continue;
        if (!isEmpty(getValues(field.name))) {
          kept += 1;
          continue;
        }
        setValue(field.name, value, { shouldDirty: true, shouldValidate: true });
        filled += 1;
      }
      if (filled === 0 && kept > 0) toast.success(t("Found. Everything was already filled in, nothing changed."));
      else if (filled === 0) toast.error(t("Found, but there was nothing to fill in."));
      else toast.success(kept > 0
        ? t("{count} details filled in. What you typed yourself stays.", { count: filled })
        : t("{count} details filled in. Check them and change what is not right.", { count: filled }));
    } catch {
      toast.error(t("Could not reach the RDW. Try again or fill in the details yourself."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button type="button" variant="outline" onClick={lookup} disabled={busy} className="h-11 gap-2 text-[15px]">
      {busy ? <Loader className="size-4 animate-spin" /> : <Search className="size-4" />}
      {t("Look up licence plate")}
    </Button>
  );
}
