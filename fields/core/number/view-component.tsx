"use client";

import { Field } from "@/types/field";

/** A number in a list: € 18.950, 64.000 km (with the field's `unit`). */
const ViewComponent = ({ value, field }: { value: unknown; field: Field }) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return <>{String(value)}</>;
  const unit = typeof (field as any)?.unit === "string" ? (field as any).unit as string : "";
  // Without a unit it may be a year (2019): leave it as it is.
  if (!unit) return <>{String(value)}</>;
  const amount = number.toLocaleString("nl-NL");
  // Money goes in front (€ 12.500), other units after (95.000 km).
  return <>{/^[€$£]$/.test(unit) ? `${unit} ${amount}` : `${amount} ${unit}`}</>;
};

export { ViewComponent };
